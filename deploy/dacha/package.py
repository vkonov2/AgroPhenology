"""Build the small, architecture-neutral Compose bundle from a local web build."""

import argparse
import hashlib
import io
from pathlib import Path
import tarfile


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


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


def package(destination: Path):
    contents = dict(files())
    contents["SHA256SUMS"] = "".join(
        f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in contents.items()
    ).encode()
    with tarfile.open(destination, "x:gz") as out:
        for name, data in contents.items():
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o644
            out.addfile(info, io.BytesIO(data))
    print(f"{destination} · {len(contents)} файлов · {destination.stat().st_size} байт")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    package(parser.parse_args().destination)
