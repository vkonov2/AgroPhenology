"""Проверка обновлений. python3 -m unittest deploy.dacha.test_package"""

import hashlib
import io
from pathlib import Path
import tarfile
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

if __package__:
    from . import package
else:
    import package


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
            f'const preload=["assets/PointMap-{tag}.css"];'
            f'const load=()=>import("./PointMap-{tag}.js")'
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
