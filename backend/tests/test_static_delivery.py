"""Доставка статики на локальных файлах без запуска сервера и без обращений к БД."""

from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient


@pytest.fixture
def site(monkeypatch, tmp_path):
    # Импорт движка SQLAlchemy требует URL даже для запросов, не использующих БД.
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://localhost:1/unused_test")
    from app import main

    directory = tmp_path / "assets"
    directory.mkdir()
    (tmp_path / "index.html").write_bytes(b"<!doctype html>" + b"<p>test</p>" * 100)
    for filename in ("app-CsS15lWD.js", "app-BOYeEJL-.css", "font-B6Sd7_ZV.woff2", "plain.js"):
        (directory / filename).write_bytes(b"/* a static asset */" * 100)
    (tmp_path / "garden.webp").write_bytes(b"RIFF" + b"WEBP" * 512)
    (tmp_path / "sprout.svg").write_bytes(b"<svg/>")
    files = main.SiteFiles(directory=tmp_path)
    monkeypatch.setattr(main, "frontend", files)
    isolated = FastAPI()
    isolated.api_route("/", methods=["GET", "HEAD"])(main.shell)
    isolated.api_route("/calendar", methods=["GET", "HEAD"])(main.shell)
    isolated.mount("/", files)
    with TestClient(isolated) as client:
        yield client


def test_only_home_requests_the_garden(site):
    assert "</garden.webp>; rel=preload; as=image" in site.get("/").headers["link"]
    assert "link" not in site.get("/calendar").headers


@pytest.mark.parametrize("path", ["/assets/app-CsS15lWD.js", "/assets/app-BOYeEJL-.css"])
def test_compressed_vite_assets(site, path):
    compressed = site.get(path, headers={"Accept-Encoding": "br, gzip"})
    assert compressed.status_code == 200
    h = compressed.headers
    assert h["content-encoding"] == "gzip"
    assert int(h["content-length"]) < len(compressed.content)
    assert h["cache-control"] == "public, max-age=31536000, immutable"
    assert h["vary"] == "Accept-Encoding"
    assert h["etag"].startswith('W/"')
    direct = site.get(path, headers={"Accept-Encoding": "gzip;q=0, identity"})
    assert "content-encoding" not in direct.headers
    assert direct.headers["vary"] == h["vary"]
    assert direct.content == compressed.content
    head = site.head(path, headers={"Accept-Encoding": "gzip"})
    assert head.headers["content-length"] == h["content-length"]
    assert head.content == b""
    again = site.get(path, headers={"Accept-Encoding": "gzip", "If-None-Match": h["etag"]})
    assert again.status_code == 304 and not again.content
    for name in ("vary", "etag", "cache-control"):
        assert again.headers[name] == h[name]


@pytest.mark.parametrize(
    "path", ["/", "/calendar", "/index.html", "/garden.webp", "/sprout.svg", "/assets/plain.js"]
)
def test_stable_urls_require_revalidation(site, path):
    first = site.get(path)
    assert first.headers["cache-control"] == "no-cache"
    head = site.head(path)
    assert head.status_code == 200 and not head.content
    assert head.headers["etag"] == first.headers["etag"]
    assert head.headers["content-length"] == first.headers["content-length"]
    again = site.get(path, headers={"If-None-Match": first.headers["etag"]})
    assert again.status_code == 304
    assert again.headers["cache-control"] == "no-cache"
    assert not again.content


def test_new_build_updates_same_path(site, tmp_path):
    first = site.get("/", headers={"Accept-Encoding": "gzip"})
    replacement = b"<p>revised</p>" * 110
    (tmp_path / "index.html").write_bytes(replacement)
    update = site.get(
        "/calendar", headers={"Accept-Encoding": "gzip", "If-None-Match": first.headers["etag"]}
    )
    assert update.headers["content-encoding"] == "gzip"
    assert update.content == replacement
    assert update.headers["etag"] != first.headers["etag"]


def test_precompressed_small_and_partial_responses(site):
    for path in ("/assets/font-B6Sd7_ZV.woff2", "/garden.webp", "/sprout.svg"):
        response = site.get(path, headers={"Accept-Encoding": "gzip"})
        assert response.status_code == 200
        assert "content-encoding" not in response.headers
    assert "immutable" in site.get("/assets/font-B6Sd7_ZV.woff2").headers["cache-control"]
    part = site.get("/assets/app-CsS15lWD.js", headers={"Range": "bytes=0-3", "Accept-Encoding": "gzip"})
    assert part.status_code == 206 and part.content == b"/* a"
    assert "content-encoding" not in part.headers
    assert site.get("/assets/missing-CsS15lWD.js").status_code == 404


def test_real_api_stays_private_and_disease_svg_revalidates(site):
    from app import main

    with TestClient(main.app) as client:
        api = client.get("/api/v1/config", headers={"Accept-Encoding": "gzip"})
        assert api.headers["cache-control"] == "private, no-store"
        assert "content-encoding" not in api.headers
        assert "set-cookie" not in api.headers
        svg = client.get("/media/diseases/apple_scab.svg", headers={"Accept-Encoding": "gzip"})
        assert svg.content == (Path(main.MEDIA_DIR) / "apple_scab.svg").read_bytes()
        assert svg.headers["cache-control"] == "no-cache"
        assert svg.headers["content-encoding"] == "gzip"
        assert svg.headers["x-content-type-options"] == "nosniff"
        again = client.get(
            "/media/diseases/apple_scab.svg", headers={"If-None-Match": svg.headers["etag"]}
        )
        assert again.status_code == 304 and not again.content
