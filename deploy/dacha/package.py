"""Build the small, architecture-neutral Compose bundle from a local web build."""

import argparse
import hashlib
import io
import re
import tarfile
import time
from html.parser import HTMLParser
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DIST = "frontend/dist/"
ASSETS = DIST + "assets/"

# Только публичные имена Vite из текущего списка форматов поставки.
ASSET = r"([A-Za-z0-9][A-Za-z0-9_-]*-[A-Za-z0-9_-]{8}\.(?:js|css|woff2|png))"
ENTRY = re.compile(r"(?:\.?/)?assets/" + ASSET)
# Vite пишет assets/... в список предзагрузки и ./... в import().
JS_REF = re.compile(r"""(['"])(?:/?assets/|\./)""" + ASSET + r"\1")
CSS_REF = re.compile(r"""url\(\s*(['"]?)(?:/?assets/|\./)?""" + ASSET + r"\1\s*\)")


class EntryAssets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.names = set()

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "link"):
            href = dict(attrs).get("src" if tag == "script" else "href")
            if href and (match := ENTRY.fullmatch(href)):
                self.names.add(match[1])


def previous_assets(path: Path):
    """Read one trusted release's Vite graph, never the older files bundled alongside it."""
    with tarfile.open(path, "r:gz") as archive:
        members = {member.name: member for member in archive}
        if len(members) != len(archive.getmembers()):
            raise ValueError(f"{path}: повторяющиеся имена в архиве")

        def read(name):
            member = members.get(name)
            if not member or not member.isfile():
                raise ValueError(f"{path}: нет обычного файла {name}")
            with archive.extractfile(member) as stream:
                data = stream.read()
            if name != "SHA256SUMS" and hashes.get(name) != hashlib.sha256(data).hexdigest():
                raise ValueError(f"{path}: не совпадает SHA256 для {name}")
            return data

        hashes = {}
        for line in read("SHA256SUMS").decode().splitlines():
            digest, name = line.split("  ", 1)
            hashes[name] = digest
        entry = EntryAssets()
        entry.feed(read(DIST + "index.html").decode())
        if not any(name.endswith(".js") for name in entry.names):
            raise ValueError(f"{path}: не найдена точка входа Vite")

        # У ленивого PointMap есть обратный импорт index.js. Обходим каждый узел один раз.
        assets = {}
        pending = entry.names
        while pending:
            name = pending.pop()
            if ASSETS + name in assets:
                continue
            data = read(ASSETS + name)
            assets[ASSETS + name] = data
            if name.endswith((".js", ".css")):
                pattern = JS_REF if name.endswith(".js") else CSS_REF
                pending.update(match[2] for match in pattern.finditer(data.decode()))
        return dict(sorted(assets.items()))


def files():
    for name in (
        "Dockerfile",
        "compose.yaml",
        "compose.analytics.yaml",
        "analytics-reader.sql",
        "README.md",
    ):
        yield name, (HERE / name).read_bytes()
    yield ".dockerignore", b"**\n!backend/**\n!frontend/dist/**\n!docs/dacha-mvp/**\n"
    paths = [
        "backend/requirements.txt",
        "backend/alembic.ini",
        "backend/alembic/env.py",
        "backend/alembic/versions/*.py",
        "backend/app/**/*.py",
        "backend/app/dashboard.css",
        "backend/app/dashboard.js",
        "backend/app/login.html",
        "backend/app/content/v05/sources.json",
        "backend/app/content/v05/dv_2027.json",
        "backend/app/providers/weights.json",
        "backend/app/content/media/*.svg",
        "docs/dacha-mvp/openapi.json",
        "docs/dacha-mvp/fixtures/calendars.json",
        "docs/dacha-mvp/fixtures/central-russia.json",
        "docs/dacha-mvp/fixtures/crops.json",
        "docs/dacha-mvp/fixtures/locations.json",
        "docs/dacha-mvp/fixtures/signals.json",
        "frontend/dist/index.html",
        "frontend/dist/*.webp",
        "frontend/dist/sprout.svg",
        "frontend/dist/licenses.txt",
        "frontend/dist/assets/*.css",
        "frontend/dist/assets/*.js",
        "frontend/dist/assets/*.woff2",
        "frontend/dist/assets/*.png",
    ]
    for pattern in paths:
        matches = sorted(ROOT.glob(pattern))
        if not matches:
            raise FileNotFoundError(pattern)
        for path in matches:
            if path != path.resolve() or not path.is_file():
                raise ValueError(path)
            yield path.relative_to(ROOT).as_posix(), path.read_bytes()


def package(destination: Path, previous: Path | None = None):
    contents = dict(files())
    if previous is not None:
        for name, data in previous_assets(previous).items():
            contents.setdefault(name, data)
    contents["SHA256SUMS"] = "".join(
        f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in contents.items()
    ).encode()
    # TarInfo defaults to the Unix epoch. With identical sizes and timestamps
    # BuildKit can reuse stale files when synchronizing a newer build context.
    packaged_at = time.time()
    with tarfile.open(destination, "x:gz") as out:
        for name, data in contents.items():
            info = tarfile.TarInfo(name)
            info.mtime = packaged_at
            info.size = len(data)
            info.mode = 0o644
            out.addfile(info, io.BytesIO(data))
    print(f"{destination} · {len(contents)} файлов · {destination.stat().st_size} байт")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument(
        "--previous", type=Path, help="Доверенный архив предыдущей поставки для уже открытых вкладок"
    )
    args = parser.parse_args()
    package(args.destination, args.previous)
