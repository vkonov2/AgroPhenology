"""Проверка обновлений. python3 -m unittest deploy.dacha.test_package"""

import gzip
import hashlib
import io
import tarfile
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

if __package__:
    from . import package, verify_release
else:
    import package
    import verify_release


INDEX = "frontend/dist/index.html"
ASSETS = "frontend/dist/assets/"


def build(tag):
    """Маленькая сборка с ленивым JS, предзагрузкой CSS и обратным импортом."""
    return {
        INDEX: (
            f'<script type="module" src="/assets/index-{tag}.js"></script>'
            f'<link rel="stylesheet" href="assets/index-{tag}.css">'
            '<link href="/assets/config.json"><link href="/assets/bundle.tar.gz">'
            '<link href="/assets/unused-00000000.html"><script src="/assets/plain.js"></script>'
            '<script src="https://example.org/assets/unused-00000000.js"></script>'
            '<!-- <script src="/assets/unused-00000000.js"></script> -->'
        ).encode(),
        ASSETS + f"index-{tag}.js": (
            f'const preload=["assets/PointMap-{tag}.css"];const load=()=>import("./PointMap-{tag}.js")'
        ).encode(),
        ASSETS + f"index-{tag}.css": b"@font-face{src:url(/assets/font-12345678.woff2)}",
        ASSETS + f"PointMap-{tag}.js": f'import "./index-{tag}.js"'.encode(),
        ASSETS + f"PointMap-{tag}.css": f'.map{{background:url("/assets/map-{tag}.png")}}'.encode(),
        ASSETS + f"map-{tag}.png": b"image",
        # При конфликте имён действующая сборка всегда имеет приоритет.
        ASSETS + "font-12345678.woff2": tag.encode(),
    }


class PackageTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def release(self, name, source, previous=None):
        path = self.root / (name + ".tar.gz")
        with patch.object(package, "files", return_value=source.items()):
            package.package(path, previous)
        return path

    def contents(self, path):
        with tarfile.open(path) as archive:
            files = {m.name: archive.extractfile(m).read() for m in archive}
            self.assertEqual(len(files), len(archive.getmembers()))
        checksums = files.pop("SHA256SUMS")
        self.assertEqual(
            checksums,
            "".join(f"{hashlib.sha256(data).hexdigest()}  {n}\n" for n, data in files.items()).encode(),
        )
        return files

    def test_same_size_changes_get_new_build_context_timestamps(self):
        names = [INDEX, "backend/app/attribution.py", verify_release.CONTRACT]
        with patch.object(package.time, "time", return_value=1800000000.125):
            old = self.release("prior", dict.fromkeys(names, b"0.5.4"))
        with patch.object(package.time, "time", return_value=1800000000.375):
            current = self.release("current", dict.fromkeys(names, b"0.5.5"))
        with tarfile.open(old) as first, tarfile.open(current) as second:
            for name in names:
                self.assertEqual(first.getmember(name).size, second.getmember(name).size)
                self.assertLess(first.getmember(name).mtime, second.getmember(name).mtime)

    def test_public_check_verifies_both_maps_without_starting_visits(self):
        old = self.release("prior", build("aaaaaaaa"))
        files = build("bbbbbbbb") | {
            verify_release.CONTRACT: b'{"info":{"version":"1"}}',
            verify_release.MEDIA + "apple_scab.svg": b"icon",
            "backend/app/settings.py": b"private",
        }
        archive = self.release("current", files, old)
        public = {
            "/" + name.removeprefix(package.DIST): data
            for name, data in self.contents(archive).items()
            if name.startswith(ASSETS)
        }
        public.update(
            {
                "/": files[INDEX],
                "/calendar": files[INDEX],
                "/media/diseases/apple_scab.svg": b"icon",
                "/health": b'{"status":"ok"}',
                "/openapi.json": files[verify_release.CONTRACT],
                "/api/v1/config": b'{"mode":"historical","metrika_enabled":false,"webvisor_enabled":false}',
            }
        )
        calls = []
        prior_map = "/assets/PointMap-aaaaaaaa.js"

        def request(method, path, headers):
            self.assertEqual(method, "GET")
            self.assertEqual(headers, {"Accept-Encoding": "gzip"})
            calls.append(path)
            cache = "public,immutable" if path.startswith("/assets/") else "no-cache"
            response = Mock(status=200)
            response.getheader.side_effect = {"Cache-Control": cache, "Content-Encoding": "gzip"}.get
            response.read.return_value = gzip.compress(public[path])
            conn.getresponse.return_value = response

        with patch.object(verify_release.http.client, "HTTPConnection") as factory:
            conn = factory.return_value
            conn.request.side_effect = request
            count = verify_release.verify(archive, "http://localhost:9000/")
            self.assertEqual(count, len(public) - 3)
            self.assertCountEqual(calls, public.keys())
            self.assertIn(prior_map, calls)
            for path, data, message in (
                (prior_map, b"stale", "PointMap-aaaaaaaa"),
                ("/calendar", b"stale", "/calendar"),
                ("/openapi.json", b'{"info":{"version":"2"}}', "API"),
                ("/api/v1/config", b'{"mode":"demo"}', "режим"),
            ):
                with (
                    self.subTest(path=path),
                    patch.dict(public, {path: data}),
                    self.assertRaisesRegex(ValueError, message),
                ):
                    verify_release.verify(archive, "http://localhost:9000")

    def test_public_check_never_requests_redirects_cookies_or_arbitrary_paths(self):
        archive = self.release(
            "check",
            build("aaaaaaaa")
            | {
                verify_release.CONTRACT: b'{"info":{"version":"1"}}',
            },
        )
        with patch.object(verify_release.http.client, "HTTPConnection") as factory:
            conn = factory.return_value
            for url in ["http://localhost/calendar", "http://user:pass@localhost", "http://localhost/?test"]:
                with self.assertRaises(ValueError):
                    verify_release.verify(archive, url)
            with self.assertRaises(ValueError):
                verify_release.routes("frontend/dist/../api/v1/crops")
            factory.assert_not_called()
            for code, headers in [(302, {"Location": "/api/v1/crops"}), (200, {"Set-Cookie": "visit=test"})]:
                conn.reset_mock()
                response = Mock(status=code)
                response.getheader.side_effect = headers.get
                conn.getresponse.return_value = response
                with self.assertRaisesRegex(ValueError, "/health"):
                    verify_release.verify(archive, "http://localhost")
                conn.request.assert_called_once_with("GET", "/health", headers={"Accept-Encoding": "gzip"})
                conn.close.assert_called_once()

    def test_open_tab_can_fetch_map_after_each_update_without_accumulating_releases(self):
        a, b, c = map(build, ["aaaaaaaa", "b_B-1234", "cccccccc"])
        extra = {
            ".env": b"secret",
            ASSETS + "config.json": b"private",
            ASSETS + "plain.js": b"no hash",
            ASSETS + "bundle.tar.gz": b"archive",
            ASSETS + "unused-00000000.js": b"unreachable",
            ASSETS + "unused-00000000.html": b"old html",
        }
        first = self.release("first", a | extra)
        second = self.release("second", b, first)
        third = self.release("third", c, second)
        self.assertEqual(self.contents(first), a | extra)
        # HTML и общие файлы только от текущей версии. Все старые зависимости
        # вкладки (включая загружаемые впервые при нажатии «На карте») доступны.
        self.assertEqual(self.contents(second), a | b)
        self.assertEqual(self.contents(third), b | c)

    def test_bad_previous_release_is_rejected_before_destination_is_created(self):
        source = build("aaaaaaaa")
        chunk = ASSETS + "PointMap-aaaaaaaa.js"
        checksums = "".join(
            f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in source.items()
        ).encode()
        for problem in ("changed", "symlink", "missing", "duplicate"):
            with self.subTest(problem=problem):
                old = self.root / "bad.tar.gz"
                with tarfile.open(old, "w:gz") as archive:
                    for name, data in (source | {"SHA256SUMS": checksums}).items():
                        item = tarfile.TarInfo(name)
                        if name == chunk:
                            if problem == "missing":
                                continue
                            if problem == "changed":
                                data = b"changed"
                            if problem == "symlink":
                                item.type = tarfile.SYMTYPE
                                item.linkname = "../../.env"
                                data = b""
                        item.size = len(data)
                        archive.addfile(item, io.BytesIO(data))
                        if name == chunk and problem == "duplicate":
                            archive.addfile(item, io.BytesIO(data))
                with self.assertRaises(ValueError):
                    self.release("new", build("bbbbbbbb"), old)
                self.assertFalse((self.root / "new.tar.gz").exists())


if __name__ == "__main__":
    unittest.main()
