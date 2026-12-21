"""Чтение через CLI и API проверяется на временной схеме из test_api."""

import json
import os
import re
import subprocess
import sys
from html import unescape
from pathlib import Path
from uuid import uuid4

import pytest
import sqlalchemy as sa

if not os.environ.get("TEST_DATABASE_URL"):
    pytest.skip("Требуется PostgreSQL *_test", allow_module_level=True)

from test_api import database, db, report  # noqa: F401 — изолированное окружение до app.db
from test_report_metrics import END, START, load_samples


@pytest.fixture
def ready():
    with db.engine.begin() as conn:
        load_samples(conn)
    return report.ReportFilters(from_at=START, to_at=END)


def test_period_and_legacy(ready):
    pilot = report.snapshot(ready)
    assert pilot["counts"]["visits"] == 5
    assert pilot["counts"]["forecasts"] == 3
    assert pilot["by_crop"]["potato"]["forecast_view"] == 2
    assert pilot["by_crop"]["potato"]["activation"]["count"] == 2
    assert pilot["by_crop"]["potato"]["activation"]["base"] == 2
    assert not pilot["diagnostics"]["no_form"]
    potatoes = report.snapshot(report.ReportFilters(crop_id="potato"))
    assert potatoes["metrics"]["path"]["activation"] == pilot["by_crop"]["potato"]["activation"]
    assert potatoes["timing"]["included"] == 2
    assert not potatoes["diagnostics"]["no_form"]
    assert pilot["by_crop"]["unknown"]["visits"] == 1
    assert pilot["by_source"]["forum"]["visits"] == 2
    assert pilot["by_source"]["garden"]["visits"] == 3
    assert pilot["metrics"]["path"]["activation"]["share"] == 0.4
    assert pilot["metrics"]["result"]["interest"]["share"] == 0.5
    with db.engine.begin() as conn:
        conn.execute(
            db.visits.insert().values(
                id=uuid4(),
                token_hash=uuid4().hex,
                mode="historical",
                created_at=START,
                expires_at=END,
            )
        )
    diagnostics = report.snapshot(report.ReportFilters(**report.ALL_GROUPS))
    assert diagnostics["counts"]["visits"] == 6
    assert diagnostics["legacy"]["historical"]["visits"] == 1
    assert sum(r["visits"] for r in diagnostics["traffic"]) == 7
    assert "visit_id" not in json.dumps(diagnostics)
    assert "token_hash" not in json.dumps(diagnostics)
    assert "metrics;path;activation;;2;5;0.4;" in report.csv_report(pilot)
    assert "2 из 5 (40,0%)" in report.text_report(pilot)


def test_cutoff_and_empty(ready):
    with db.engine.connect() as conn:
        cutoff = conn.scalar(
            sa.select(db.answer_history.c.created_at).where(db.answer_history.c.version == 2)
        )
    subset = report.snapshot(report.ReportFilters(to_at=cutoff))
    assert subset["counts"]["positive_visits"] == 2
    assert subset["counts"]["unfinished"] == 2
    empty = report.snapshot(report.ReportFilters(to_at=START))
    assert empty["metrics"]["path"]["activation"]["share"] is None
    assert "Нет данных" in report.text_report(empty)
    no_model = report.snapshot(report.ReportFilters(crop_id="pepper"))
    assert no_model["metrics"]["path"]["forecast_success"]["unavailable"]
    assert no_model["metrics"]["path"]["forecast_requested"]["share"] == 1


def test_cli(ready):
    args = ["--from-at", "2026-12-19T09:00", "--to-at", "2026-12-19T21:00"]
    raw = subprocess.check_output(
        [sys.executable, "-m", "app.report", "--json", *args],
        cwd=Path(__file__).resolve().parents[1],
        env={**os.environ, "DATABASE_URL": db.engine.url.render_as_string(hide_password=False)},
    )
    assert json.loads(raw) == report.snapshot(ready)


def test_filters_and_pending_receipt(ready):
    by_device = report.snapshot(report.ReportFilters(device="mobile", utm_source="forum"))
    assert not by_device["counts"]["visits"]
    internal = report.snapshot(report.ReportFilters(traffic_type="internal"))
    assert internal["counts"]["visits"] == 1
    assert report.snapshot(report.ReportFilters(has_forecast="no"))["counts"]["visits"] == 1
    assert report.snapshot(report.ReportFilters(crop_id="apple"))["counts"]["answered_visits"] == 0
    with db.engine.begin() as conn:
        conn.execute(db.answer_history.update().values(delivered_at=None))
        conn.execute(db.events.delete().where(db.events.c.name == "interest_saved"))
    lost = report.snapshot(ready)
    assert lost["diagnostics"]["delivery_pending"] == 2
    assert lost["counts"]["positive_visits"] == 1
    assert lost["metrics"]["result"]["interest"]["share"] == 0.5


def test_closed_dashboard_and_export(ready, monkeypatch):
    from app.dashboard import ENDPOINT, PAGE, PASSWORD_ENV, ReportSnapshot
    from app.main import app
    from fastapi.testclient import TestClient

    params = {"from_at": "2026-12-19T09:00", "to_at": "2026-12-19T21:00"}
    password = uuid4().hex
    monkeypatch.delenv(PASSWORD_ENV, raising=False)
    with TestClient(app) as c:
        for path in (ENDPOINT, PAGE):
            assert c.get(path).status_code == 404
        monkeypatch.setenv(PASSWORD_ENV, password)
        for path in (ENDPOINT, PAGE):
            response = c.get(path)
            assert response.status_code == 401 and response.headers["WWW-Authenticate"].startswith(
                "Basic"
            )
            assert c.get(path, auth=("team", "bad")).status_code == 401
        auth = ("team", password)
        assert c.get(ENDPOINT + "?foo=bar", auth=auth).status_code == 422
        assert c.get(ENDPOINT + "?mode=all&mode=demo", auth=auth).status_code == 422
        assert (
            c.get(ENDPOINT + "?from_at=2027-01-01&to_at=2026-12-01", auth=auth).status_code == 422
        )
        expected = report.snapshot(ready)
        data = c.get(ENDPOINT, params=params, auth=auth)
        assert data.status_code == 200, data.text
        assert data.json() == expected
        ReportSnapshot.model_validate(data.json())
        table = c.get(ENDPOINT, params={**params, "format": "csv"}, auth=auth)
        assert table.text.lstrip("\ufeff") == report.csv_report(expected)
        page = c.get(PAGE, params={**params, "crop_id": "", "device": ""}, auth=auth)
        assert page.status_code == 200, page.text
        assert "no-store" in page.headers["cache-control"]
        assert "2 из 5" in page.text and "40,0%" in page.text
        assert "Активация</th>" in page.text
        assert "100,0%</strong><small>2 из 2</small>" in page.text
        assert "<li>Для выбранных культур нет погодного расчёта</li>" in page.text
        assert data.json()["counts"]["fixture_visits"] == 5
        assert "ТЕСТОВЫЕ ВИЗИТЫ V1–V6" in page.text
        assert "ТЕСТОВЫЕ ВИЗИТЫ" not in c.get(
            PAGE, params={"app_version": "0.5.0"}, auth=auth
        ).text
        with db.engine.begin() as conn:
            conn.execute(
                db.visits.update()
                .where(db.visits.c.utm_source == "forum")
                .values(app_version="0.5.0")
            )
        mixed = c.get(PAGE, params=params, auth=auth)
        assert "ВКЛЮЧЕНЫ ТЕСТОВЫЕ ВИЗИТЫ" in mixed.text
        assert c.get(ENDPOINT, params=params, auth=auth).json()["counts"]["fixture_visits"] == 3
        assert password not in page.text and "visit_id" not in page.text


def test_unavailable_features_and_material_context(ready):
    by_crop = report.snapshot(report.ReportFilters(crop_id="onion"))
    assert by_crop["metrics"]["historical"]["advice_demand"]["unavailable"]
    scoped = report.snapshot(report.ReportFilters(context="reference"))
    assert scoped["metrics"]["historical"]["advice_reach"]["unavailable"]
    assert scoped["metrics"]["result"]["reach"]["share"] is None
    assert scoped["stages"]["advice_open"]["events"] == 0
    assert scoped["counts"]["answered_visits"] == 0


@pytest.mark.parametrize(
    "dates",
    [
        {"from_at": "2099-12-01", "to_at": "2099-12-02"},
        {"from_at": "2099-12-01"},
        {"from_at": "2026-12-19", "to_at": "2026-12-20"},
    ],
)
def test_exports_from_dashboard_links_also_work_for_an_empty_future_period(ready, monkeypatch, dates):
    from app.dashboard import PAGE, PASSWORD_ENV
    from app.main import app
    from fastapi.testclient import TestClient

    password = uuid4().hex
    monkeypatch.setenv(PASSWORD_ENV, password)
    auth = ("team", password)
    with TestClient(app) as c:
        page = c.get(PAGE, params=dates, auth=auth)
        assert page.status_code == 200
        links = re.findall(r'href="([^"]+)" download', page.text)
        assert len(links) == 2
        for href in links:
            response = c.get(unescape(href), auth=auth)
            assert response.status_code == 200
            visits = 0 if dates["from_at"].startswith("2099") else 5
            if href.endswith("json"):
                assert response.json()["counts"]["visits"] == visits
            else:
                assert f"counts;;visits;{visits};" in response.text


def test_unavailable_paths_are_not_zero_conversion_or_empty_launches(ready):
    pilot = report.snapshot(ready)
    pepper = report.snapshot(report.ReportFilters(crop_id="pepper"))
    for data in (pepper, report.snapshot(report.ReportFilters(has_forecast="no"))):
        activation = data["metrics"]["path"]["activation"]
        assert activation["base"] == 1
        assert activation["share"] is None and activation["unavailable"]
        assert data["by_source"]["garden"]["activation"] == activation
        assert data["by_crop"]["pepper"]["activation"] == activation
        assert pilot["by_crop"]["pepper"]["activation"] == activation
        assert data["metrics"]["path"]["forecast_requested"]["share"] == 1
        assert data["metrics"]["calendar_only"]["interest"]["share"] == 0
    with_model = report.snapshot(report.ReportFilters(has_forecast="yes"))
    assert with_model["metrics"]["path"]["calendar_only"]["unavailable"]
    assert with_model["by_source"]["garden"]["forecast_requested"]["unavailable"]
    assert pilot["by_crop"]["onion"]["success"]["share"] == 0
    assert pilot["by_crop"]["potato"]["calendar_interest"]["unavailable"]
    assert pilot["metrics"]["path"]["activation"]["share"] == 2 / 5
    scoped = report.snapshot(report.ReportFilters(context="historical"))
    assert scoped["by_crop"]["potato"]["interest"]["unavailable"]
    assert scoped["by_source"]["garden"]["interest"]["unavailable"]
