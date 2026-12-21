"""Приёмка отдельного HTTPS кабинета в изолированной схеме PostgreSQL."""

import os
from pathlib import Path
from uuid import uuid4

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

if not os.environ.get("TEST_DATABASE_URL"):
    pytest.skip("Требуется PostgreSQL *_test", allow_module_level=True)

# Тестовая схема и DATABASE_URL должны быть настроены до импорта app.db.
from test_api import database, db  # noqa: F401, I001
from test_report_metrics import END, load_samples
from app import dashboard, portal, report

ORIGIN = "https://testserver:8443"
HEADERS = {"Origin": ORIGIN}


@pytest.fixture
def login(tmp_path, monkeypatch):
    password = uuid4().hex
    source = tmp_path / "login.hash"
    source.write_text(portal.hash_password(password.encode()))
    monkeypatch.setenv("DACHA_ANALYTICS_STANDALONE", "1")
    monkeypatch.setenv("DACHA_LOGIN_FILE", str(source))
    with TestClient(portal.app, base_url=ORIGIN, follow_redirects=False) as client:
        yield client, {"username": "team", "password": password}


def test_separate_site_and_exit(login):
    client, fields = login
    with db.engine.begin() as conn:
        load_samples(conn)
    landing = client.get("/")
    assert landing.headers["referrer-policy"] == "same-origin"
    assert "Вход в аналитику" in landing.text and "no-store" in landing.headers["Cache-Control"]
    assert fields["password"] not in landing.text
    for path in (dashboard.ENDPOINT, dashboard.ENDPOINT + "?format=csv", "/dashboard.js"):
        assert client.get(path).status_code == 401
    assert client.get(dashboard.PAGE).headers["location"] == "/"
    reply = client.post("/login", headers=HEADERS, data=fields)
    assert reply.status_code == 303 and reply.headers["location"] == dashboard.DIAGNOSTIC
    assert all(v in reply.headers["set-cookie"] for v in ("Secure", "HttpOnly", "SameSite=strict"))
    token = client.cookies[portal.COOKIE]
    page = client.get(dashboard.DIAGNOSTIC)
    assert (
        page.status_code == 200
        and "Выйти" in page.text
        and "no-store" in page.headers["cache-control"]
    )
    assert fields["password"] not in page.text and token not in page.text
    assert client.get("/dashboard.js").headers["content-type"].startswith("text/javascript")
    fixed = client.get(dashboard.ENDPOINT, params={"to_at": END.isoformat()})
    assert fixed.json() == report.snapshot(report.ReportFilters(to_at=END))
    assert client.get(dashboard.ENDPOINT + "?format=csv").text.startswith("\ufeffБлок;")
    assert client.get(dashboard.PAGE + "?mode=demo&mode=all").status_code == 422
    assert client.get(dashboard.ENDPOINT + "?from_at=invalid").status_code == 422
    for path in ("/api/v1/crops", "/openapi.json", "/calendar", "/docs"):
        assert client.get(path).status_code == 404
    assert client.post("/logout", headers=HEADERS).status_code == 303
    assert portal.COOKIE not in client.cookies
    assert not client.app.state.access.active(token)
    assert client.get(dashboard.ENDPOINT).status_code == 401
    with db.engine.connect() as conn:
        assert conn.scalar(sa.select(sa.func.count()).select_from(db.visits)) == 6


def test_sign_in_validation_and_lifetime(login):
    client, fields = login
    assert client.get("http://testserver/").status_code == 400
    assert client.post("/login", data=fields).status_code == 403
    assert (
        client.post(
            "/login", data=fields, headers={"Origin": "https://testserver:8444"}
        ).status_code
        == 403
    )
    assert client.post("/login", headers=HEADERS, json=fields).status_code == 415
    assert client.post("/login", data={"username": "a" * 1500}, headers=HEADERS).status_code == 413
    for key in ("username", "password"):
        rejected = client.post("/login", headers=HEADERS, data={**fields, key: "no"})
        assert rejected.status_code == 401 and portal.COOKIE not in client.cookies
    assert client.post("/login", headers=HEADERS, data=fields).status_code == 303
    token = client.cookies[portal.COOKIE]
    client.app.state.access.sessions[token] = 0
    assert client.get(dashboard.PAGE).headers["location"] == "/"
    assert client.get(dashboard.ENDPOINT + "?format=csv").status_code == 401


def test_limit_and_restart(login, monkeypatch):
    client, fields = login
    monkeypatch.setattr(portal, "MAX_ATTEMPTS", 1)
    assert (
        client.post("/login", headers=HEADERS, data={**fields, "password": "no"}).status_code == 401
    )
    busy = client.post("/login", headers=HEADERS, data=fields)
    assert busy.status_code == 429 and "Retry-After" in busy.headers
    monkeypatch.setattr(portal, "WINDOW", 0)
    assert client.post("/login", headers=HEADERS, data=fields).status_code == 303
    new_access = portal.Access(Path(os.environ["DACHA_LOGIN_FILE"]))
    assert not new_access.active(client.cookies[portal.COOKIE])
