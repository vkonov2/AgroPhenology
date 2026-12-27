"""Сверка публичного сайта с доверенной поставкой без создания визитов."""

import argparse
import gzip
import hashlib
import http.client
import io
import json
import re
import tarfile
from pathlib import Path
from urllib.parse import urlsplit

if __package__:
    from . import package
else:
    import package


MEDIA = "backend/app/content/media/"
CONTRACT = "docs/dacha-mvp/openapi.json"
ROOT_FILES = {
    "botanical.webp",
    "botanical-orchard.webp",
    "garden-evening.webp",
    "garden.webp",
    "sprout.svg",
    "licenses.txt",
}


def routes(name: str) -> tuple[str, ...]:
    # Не превращать произвольное имя из SHA256SUMS в адрес запроса.
    if name.startswith(MEDIA):
        basename = name.removeprefix(MEDIA)
        if not re.fullmatch(r"[a-z0-9_-]+\.svg", basename):
            raise ValueError(f"Неизвестная иллюстрация в поставке: {name}")
        return ("/media/diseases/" + basename,)
    if not name.startswith(package.DIST):
        return ()
    path = name.removeprefix(package.DIST)
    if path == "index.html":
        return ("/", "/calendar")
    if path in ROOT_FILES or (path.startswith("assets/") and package.ENTRY.fullmatch(path)):
        return ("/" + path,)
    raise ValueError(f"Неизвестный ресурс сайта в поставке: {name}")


def verify(archive: Path, origin: str) -> int:
    url = urlsplit(origin)
    if (
        url.scheme not in ("https", "http")
        or not url.hostname
        or url.username is not None
        or url.path not in ("", "/")
        or url.query
        or url.fragment
    ):
        raise ValueError("Укажите корневой адрес сайта без логина, пароля и параметров")
    current = package.previous_assets(archive)
    if not any(path.startswith(package.ASSETS + "PointMap-") and path.endswith(".js") for path in current):
        raise ValueError("Страница из поставки не подключает карту")
    with tarfile.open(archive, "r:gz") as bundle:
        sums = bundle.extractfile("SHA256SUMS").read().decode().splitlines()
        hashes = {name: digest for digest, name in (line.split("  ", 1) for line in sums)}
        if len(hashes) != len(sums) or (set(hashes) | {"SHA256SUMS"}) != set(bundle.getnames()):
            raise ValueError("Несовпадение состава поставки и SHA256SUMS")
        version = json.load(bundle.extractfile(CONTRACT))["info"]["version"]
        expected = {path: digest for name, digest in hashes.items() for path in routes(name)}

    client = http.client.HTTPSConnection if url.scheme == "https" else http.client.HTTPConnection
    connection = client(url.hostname, url.port, timeout=15)

    def get(path: str) -> bytes:
        # HTTPConnection не переходит по редиректам и не сохраняет cookie.
        connection.request("GET", path, headers={"Accept-Encoding": "gzip"})
        response = connection.getresponse()
        if response.status != 200:
            raise ValueError(f"{path}: HTTP {response.status}")
        if response.getheader("Set-Cookie") is not None:
            raise ValueError(f"{path}: неожиданный заголовок Set-Cookie")
        if path in expected:
            directive = "immutable" if path.startswith("/assets/") else "no-cache"
            cache = response.getheader("Cache-Control", "").lower()
            if directive not in {part.strip() for part in cache.split(",")}:
                raise ValueError(f"{path}: отсутствует {directive}")
        limit = 5 * 1024 * 1024
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError(f"{path}: слишком большой ответ")
        if response.getheader("Content-Encoding") == "gzip":
            with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
                data = stream.read(limit + 1)
                if len(data) > limit:
                    raise ValueError(f"{path}: слишком большой ответ после распаковки")
        return data

    try:
        if json.loads(get("/health")) != {"status": "ok"}:
            raise ValueError("Сервер не подтвердил готовность")
        if json.loads(get("/openapi.json"))["info"]["version"] != version:
            raise ValueError("Версия API отличается от поставки")
        config = json.loads(get("/api/v1/config"))
        if (
            config["mode"] != "historical"
            or config["metrika_enabled"] is not False
            or config["webvisor_enabled"] is not False
        ):
            raise ValueError("Проверьте режим календаря и внешние счётчики")
        for path, digest in expected.items():
            if hashlib.sha256(get(path)).hexdigest() != digest:
                raise ValueError(f"{path}: контрольная сумма не совпала с поставкой")
    finally:
        connection.close()
    return len(expected)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("origin")
    args = parser.parse_args()
    print(f"Проверены версия API, режим сайта и файлы по {verify(args.archive, args.origin)} адресам.")
