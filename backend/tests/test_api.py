"""Интеграционные тесты в изолированной временной схеме PostgreSQL."""

import hashlib
import json
import os
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID, uuid4

import pytest
import sqlalchemy as sa
from alembic.config import Config
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator

from alembic import command

if not os.getenv("TEST_DATABASE_URL"):
    pytest.skip("Задайте отдельный TEST_DATABASE_URL с именем базы *_test", allow_module_level=True)

url = sa.make_url(os.environ["TEST_DATABASE_URL"])
if url.get_backend_name() != "postgresql" or not (url.database or "").endswith("_test"):
    raise ValueError("Для тестов требуется отдельная база PostgreSQL с суффиксом _test")

schema = "dacha_test_" + uuid4().hex
target = url.update_query_dict({"options": f"-csearch_path={schema}"})
os.environ["DATABASE_URL"] = target.render_as_string(hide_password=False)
os.environ["RISK_MODE"] = "demo"

from app import db, report, seed, service, settings
from app.main import SPEC, app


@pytest.fixture(autouse=True)
def database():
    assert db.engine.url == target
    with db.engine.begin() as conn:
        conn.execute(sa.schema.CreateSchema(schema))
    try:
        command.upgrade(Config(str(Path(__file__).resolve().parents[1] / "alembic.ini")), "head")
        with db.engine.begin() as conn:
            seed.seed(conn)
        yield
    finally:
        with db.engine.begin() as conn:
            conn.execute(sa.schema.DropSchema(schema, cascade=True))
        db.engine.dispose()


@pytest.fixture
def client():
    with TestClient(app, base_url="https://testserver/api/v1/") as c:
        yield c


def check(response, schema_name, status=200):
    assert response.status_code == status, response.text
    value = response.json()
    Draft202012Validator(
        {"components": SPEC["components"], "$ref": "#/components/schemas/" + schema_name}
    ).validate(value)
    return value


def error(response, code):
    problem = check(response, "Error", code)["error"]
    UUID(problem["request_id"])
    return problem["code"]


def request(**kwargs):
    return dict(
        {"year": 2027, "request_id": str(uuid4()), "crop_id": "potato", "cell_id": "mo_01"}, **kwargs
    )


def calculate(client, **kwargs):
    return check(client.post("forecast", json=request(**kwargs)), "Forecast")


def test_startup_and_catalogue(client):
    check(client.get("health"), "Health")
    crops = client.get("crops")
    assert "httponly" in crops.headers["set-cookie"].lower()
    assert "secure" in crops.headers["set-cookie"].lower()
    assert "samesite=lax" in crops.headers["set-cookie"].lower()
    assert crops.headers["x-visit-renewed"] == "1"
    assert "no-store" in crops.headers["cache-control"]
    with db.engine.begin() as conn:
        seed.seed(conn)
        assert seed.ready(conn)
        assert conn.scalar(sa.select(sa.func.count()).select_from(db.calendar_events)) == 12
        token = conn.scalar(sa.select(db.visits.c.token_hash))
        assert token != client.cookies["visit"]
        assert token == service.token_hash(client.cookies["visit"])
    assert "set-cookie" not in client.get("crops").headers
    assert len(crops.json()) == 14
    supported = [item for item in crops.json() if item["forecast_available"]]
    assert len(supported) == 6
    for crop in supported:
        card = check(client.get(f"diseases/{crop['disease_id']}"), "Disease")
        assert card["title"] == crop["disease_title"]
        media = client.get("https://testserver" + card["media"][0]["src"])
        assert media.status_code == 200
        assert media.headers["content-type"].startswith("image/svg+xml")
    assert client.get("locations", params={"q": "иСТ"}).json()[0]["title"] == "Истра"
    assert not client.get("locations", params={"q": "%"}).json()
    assert len(client.get("locations").json()) == 3
    check(client.get("calendar?crop_id=potato&cell_id=mo_01&year=2027"), "Calendar")


def test_grid_forecast_retains_selected_cell_and_demo_source(client, monkeypatch):
    locations = client.get("locations")
    assert locations.headers["permissions-policy"] == "geolocation=(self), camera=(), microphone=()"
    assert locations.headers["referrer-policy"] == "no-referrer"
    cell_id = "ru_28_127"  # Казань
    template = "calendar?crop_id=potato&year=2027&cell_id="
    cal = check(client.get(template + cell_id), "Calendar")
    other = check(client.get(template + "mo_01"), "Calendar")
    assert cal["calendar_id"] != other["calendar_id"]
    assert cal["events"] == other["events"] and cal["layers"] == other["layers"]
    assert cal["mode"] == "demo" and cal["region"] == "mo"
    with db.engine.connect() as conn:
        assert not conn.scalar(sa.select(db.cells.c.region).where(db.cells.c.cell_id == cell_id))

    body = request(cell_id=cell_id)
    forecast = check(client.post("forecast", json=body), "Forecast")
    assert forecast["cell_id"] == cell_id
    assert forecast["mode"] == "demo" and forecast["model_version"] == "fixture-v1:mo_01"
    assert forecast["weeks"] == calculate(client)["weeks"]
    assert check(client.post("forecast", json=body), "Forecast") == forecast
    assert error(client.post("forecast", json={**body, "cell_id": "mo_01"}), 409) == "REQUEST_CONFLICT"
    fid = forecast["forecast_id"]
    assert check(client.get("forecast/" + fid), "Forecast") == forecast
    check(client.get(f"recommendations?forecast_id={fid}&week_start=2027-07-12"), "Advice")
    assert calculate(client, cell_id=cell_id)["cell_id"] == cell_id
    assert client.get("locations").json() == locations.json()
    with db.engine.connect() as conn:
        assert conn.scalar(sa.select(db.cells.c.region).where(db.cells.c.cell_id == cell_id)) == "central_ru"
        assert conn.scalar(sa.select(sa.func.count()).select_from(db.cells)) == 4

    monkeypatch.setattr(settings, "MODE", "historical")
    client.get("crops")
    current = check(client.get(template + cell_id), "Calendar")
    assert current["layers"]
    assert current.items() >= dict(crop_id="potato", year=2027, region="central_ru",
                                   mode="historical", events=[]).items()
    assert error(client.post("forecast", json=request(cell_id=cell_id)), 503) == "SOURCE_UNAVAILABLE"
    error(client.get("forecast/" + fid), 404)


def test_grid_rejects_bad_cells_and_precise_locations(client):
    client.get("crops")
    template = "calendar?crop_id=potato&year=2027&cell_id="
    for cell in ("ru_0_0", "ru_41_60", "ru_3_201", "ru_02_31", "ru_21_58", "ru_unknown"):
        error(client.get(template + cell), 404)
        error(client.post("forecast", json=request(cell_id=cell)), 404)
    error(client.post("forecast", json=request(cell_id="ru_28_127", crop_id="unknown")), 404)
    for result in (
        client.get(template + "ru_28_127&lat=55.79435&lng=49.11149"),
        client.post("forecast", json=request(cell_id="ru_28_127", lat=55.79435, lng=49.11149)),
        client.post("events", json={"event_id": str(uuid4()), "name": "location_change", "lat": 55.79435}),
    ):
        error(result, 422)
        assert "55.79435" not in result.text and "49.11149" not in result.text
    with db.engine.connect() as conn:
        assert conn.scalar(sa.select(sa.func.count()).select_from(db.cells)) == 3
        assert not conn.scalar(sa.select(sa.func.count()).select_from(db.forecasts))


def test_visit_receipt_reflects_other_tab_without_leaking_to_new_visit(client):
    assert client.get("crops").headers["X-Visit-Choice"] == "none"
    fid = calculate(client)["forecast_id"]
    for value in ("later", "interested"):
        other_tab = client.post("interest", json={"forecast_id": fid, "choice": value})
        assert other_tab.status_code == 200
        catalogue = client.get("crops")
        assert catalogue.headers["X-Visit-Choice"] == value
        assert "no-store" in catalogue.headers["Cache-Control"]
        recalculated = client.post("forecast", json=request())
        assert recalculated.headers["X-Visit-Choice"] == value
        assert "no-store" in recalculated.headers["Cache-Control"]
    client.cookies.clear()
    renewed = client.get("crops")
    assert renewed.headers["X-Visit-Renewed"] == "1"
    assert renewed.headers["X-Visit-Choice"] == "none"
    assert client.post("forecast", json=request()).headers["X-Visit-Choice"] == "none"


def test_validation_and_origin(client):
    client.get("crops")
    for wrong in (
        {"year": "2027"},
        {"year": 2027.0},
        {"year": 2028},
        {"mode": "demo"},
        {"crop_id": "X"},
        {"request_id": "wrong"},
        {"request_id": uuid4().hex},
    ):
        error(client.post("forecast", json=request(**wrong)), 422)
    error(client.get("locations?q=" + "x" * 65), 422)
    error(client.get("locations?q=x&q=y"), 422)
    error(client.get("crops?injected=1"), 422)
    error(client.get("forecast/invalid"), 422)
    error(client.get("unknown"), 404)
    for origin in ("https://evil.example", "null", "http://testserver"):
        error(client.post("forecast", json=request(), headers={"origin": origin}), 403)
    check(client.post("forecast", json=request(), headers={"origin": "https://testserver"}), "Forecast")
    event = {"name": "week_open", "event_id": str(uuid4())}
    for wrong in ({"name": "unknown"}, {"crop_id": None}, {"note": "секрет"}):
        error(client.post("events", json={**event, **wrong}), 422)


def test_concurrency_snapshot_and_restart(client):
    client.get("crops")
    body = request()
    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(lambda _: client.post("forecast", json=body), range(12)))
    first = check(results[0], "Forecast")
    assert all(check(r, "Forecast") == first for r in results)
    error(client.post("forecast", json={**body, "cell_id": "mo_02"}), 409)
    with db.engine.begin() as conn:
        assert conn.scalar(sa.select(sa.func.count()).select_from(db.forecasts)) == 1
        seed.seed(conn)
    with pytest.raises(sa.exc.DatabaseError), db.engine.begin() as conn:
        conn.execute(db.forecasts.update().values(result={}))
    db.engine.dispose()
    assert client.get("forecast/" + first["forecast_id"]).json() == first
    assert calculate(client)["forecast_id"] != first["forecast_id"]


def test_ownership_and_inactivity(client):
    client.get("crops")
    fid = calculate(client)["forecast_id"]
    advice = f"recommendations?forecast_id={fid}&week_start="
    body = {"forecast_id": fid, "choice": "interested"}
    check(client.get(advice + "2027-07-12"), "Advice")
    for day in ("2027-07-26", "2027-07-13", "2027-04-05"):
        error(client.get(advice + day), 422)
    with TestClient(app, base_url="https://testserver/api/v1/") as other:
        other.get("crops")
        error(other.get("forecast/" + fid), 404)
        error(other.get(advice + "invalid"), 404)
        error(other.post("interest", json=body), 404)
        error(
            other.post(
                "events", json={"event_id": str(uuid4()), "name": "week_open", "forecast_id": fid}
            ),
            404,
        )
    with db.engine.begin() as conn:
        conn.execute(db.visits.update().values(expires_at=datetime.now(UTC) - timedelta(seconds=1)))
    assert error(client.get("forecast/" + fid), 404) == "VISIT_EXPIRED"
    assert client.get("crops").headers["x-visit-renewed"] == "1"
    error(client.post("interest", json=body), 404)
    error(client.get("forecast/" + fid), 404)


def test_report_and_interest(client):
    with db.engine.begin() as conn:
        assert "нет данных" in report.render(report.summary(conn, "demo"))
    client.get("crops")

    def track(name, **fields):
        args = dict(name=name, event_id=str(uuid4()), **fields)
        for _ in range(2):
            assert client.post("events", json=args).status_code == 204

    track("calendar_view")
    for params in ({}, {"cell_id": "mo_02"}, {"crop_id": "apple", "cell_id": "mo_02"}):
        track("forecast_click")
        fid = calculate(client, **params)["forecast_id"]
        for _ in range(2):
            track("forecast_view", forecast_id=fid)
    track("advice_open", forecast_id=fid)
    for answer in ("interested", "later", "interested"):
        choice = {"forecast_id": fid, "choice": answer}
        assert check(client.post("interest", json=choice), "Receipt") == {
            "saved": True,
            "choice": answer,
        }
    with db.engine.connect() as conn:
        assert conn.scalar(sa.select(sa.func.count()).select_from(db.events)) == 8
        result = report.summary(conn, "demo")
        assert result["visits"] == result["multi_crop_visits"] == 1
        assert result["interests"] == result["positive_interests"] == 1
        assert result["distinct_crops"] == 2 and result["forecasts"] == 3
        assert all(r["share"] == 1 for r in result["ratios"].values())
        assert report.summary(conn, "historical")["visits"] == 0
    client.cookies.clear()
    client.get("crops")
    track("calendar_view")
    with db.engine.connect() as conn:
        ratios = report.summary(conn, "demo")["ratios"]
        assert ratios["results_per_calendar"] == {"count": 1, "base": 2, "share": 0.5}
        assert ratios["positive_per_result"]["share"] == 1


def test_report_identifies_incomplete_event_sequences_without_rebuilding_funnel(client):
    client.get("crops")
    fid = calculate(client)["forecast_id"]
    assert client.post("events", json={
        "name":"forecast_view", "event_id":str(uuid4()), "forecast_id":fid,
    }).status_code == 204
    client.cookies.clear()
    client.get("crops")
    second = calculate(client)["forecast_id"]
    assert client.post("interest", json={"choice":"interested","forecast_id":second}).status_code == 200
    with db.engine.connect() as conn:
        totals = report.summary(conn, "demo")
    assert totals["diagnostics"] == {"result_without_calendar": 1, "answer_without_result": 1}
    assert totals["positive_interests"] == 1
    assert totals["ratios"]["results_per_calendar"]["base"] == 0
    assert totals["ratios"]["positive_per_result"] == {"count": 0, "base": 1, "share": 0.0}


def test_no_working_source_or_drafts(client, monkeypatch):
    client.get("crops")
    fid = calculate(client)["forecast_id"]
    with db.engine.begin() as conn:
        conn.execute(db.diseases.update().values(status="pending", summary="Черновик"))
        conn.execute(db.advice.update().values(status="pending", actions=["Черновик"]))
    for path in ("diseases/potato_blight", f"recommendations?forecast_id={fid}&week_start=2027-07-12"):
        reply = client.get(path)
        assert error(reply, 503) == "SOURCE_UNAVAILABLE"
        assert "Черновик" not in reply.text
    monkeypatch.setattr(settings, "MODE", "historical")
    client.get("crops")
    assert error(client.post("forecast", json=request()), 503) == "SOURCE_UNAVAILABLE"
    error(client.get("forecast/" + fid), 404)
    with db.engine.connect() as conn:
        assert report.summary(conn, "historical")["forecasts"] == 0


def test_legacy_descriptions_cannot_publish_demo_text_in_historical(client, monkeypatch):
    monkeypatch.setattr(settings, "MODE", "historical")
    client.get("crops")
    path = "diseases/potato_blight"
    with db.engine.begin() as conn:
        conn.execute(
            db.diseases.update().where(db.diseases.c.disease_id == "potato_blight").values(
                status="reviewed",
                reviewer="editor",
                reviewed_at=datetime.now(UTC),
                sources=["Календарь наблюдений"],
                media=[],
                summary="Описание",
                symptoms=["Тестовые данные"],
            )
        )
    hidden = client.get(path)
    assert error(hidden, 503) == "SOURCE_UNAVAILABLE"
    assert "Тестовые данные" not in hidden.text
    with db.engine.begin() as conn:
        conn.execute(
            db.diseases.update().where(db.diseases.c.disease_id == "potato_blight").values(
                symptoms=["Изменения листьев"]
            )
        )
    assert client.get(path).json()["symptoms"] == ["Изменения листьев"]


def test_database_failure_is_json(client, monkeypatch):
    def fail():
        raise sa.exc.TimeoutError("закрытые сведения")

    monkeypatch.setattr(db.engine, "begin", fail)
    reply = client.get("health")
    assert error(reply, 503) == "DATABASE_UNAVAILABLE"
    assert "закрытые сведения" not in reply.text


def test_partial_series_do_not_invent_signals_or_advice(client, monkeypatch):
    from app.providers import MONDAYS, SEASONS, WeeklySignals

    class Provider:
        def weekly_signals(self, crop_id, cell_id, year):
            return WeeklySignals(weeks, "test", "test")

    client.get("crops")
    monkeypatch.setattr(service, "get_provider", lambda mode: Provider())
    negative = {y: False for y in SEASONS}
    for weeks, levels in [
        ({}, {"insufficient"}),
        ({day: negative for day in MONDAYS}, {"none"}),
        ({MONDAYS[0]: negative}, {"none", "insufficient"}),
    ]:
        result = calculate(client)
        assert len(result["weeks"]) == 30
        assert {w["level"] for w in result["weeks"]} == levels
        assert not any(w["hits"] for w in result["weeks"])
        error(
            client.get(
                "recommendations",
                params={
                    "forecast_id": result["forecast_id"],
                    "week_start": MONDAYS[0].isoformat(),
                },
            ),
            422,
        )


def test_failed_transaction_can_be_retried(client, monkeypatch):
    client.get("crops")
    body = request()
    with monkeypatch.context() as patch:
        original = service.calculate

        def after_insert(*args):
            original(*args)
            raise sa.exc.TimeoutError()

        patch.setattr(service, "calculate", after_insert)
        assert error(client.post("forecast", json=body), 503) == "DATABASE_UNAVAILABLE"
    with db.engine.connect() as conn:
        assert not conn.scalar(sa.select(sa.func.count()).select_from(db.forecasts))
    first = check(client.post("forecast", json=body), "Forecast")
    assert check(client.post("forecast", json=body), "Forecast") == first


@pytest.mark.parametrize(("crop", "code", "node", "start", "end"), [
    ("potato", "C5-P", (55.75, 49), "2027-05-25", "2027-09-19"),
    ("apple", "O4", (56, 48.75), "2027-04-05", "2027-09-18"),
    ("onion", "DOWNCAST", (55.75, 49), "2027-04-05", "2027-10-31"),
    ("tomato", "Hutton", (55.75, 49), "2027-04-05", "2027-10-31"),
    ("cucumber", "Neufeld", (55.75, 49), "2027-04-05", "2027-10-31"),
    ("strawberry", "Bulger", (55.75, 49), "2027-04-05", "2027-10-31"),
])
def test_historical_forecasts_keep_selected_location_and_version(client, monkeypatch, tmp_path,
                                                                crop, code, node, start, end):
    from datetime import date

    from app.providers import HistoricalProvider, archive, weather
    monkeypatch.setattr(settings, "MODE", "historical")
    adapter = archive.WeatherAdapter(crop, tmp_path, True)
    provider = HistoricalProvider({crop: adapter})
    monkeypatch.setattr(service, "get_provider", lambda mode: provider)
    # Only input rows are synthetic. Exercise both kinds of models and the real database.
    def rows(kind, pt, raw):
        assert pt == node and kind == crop
        day = (dict(T2M=19, T2M_MIN=14, T2M_MAX=22, RH2M=80, PRECTOTCORR=2)
               if kind == "apple" else dict(temperature_mean_c=19, minimum_temperature_c=14,
               relative_humidity_mean_pct=80, precipitation_sum_mm=2, high_humidity_hours=9))
        if kind not in ("apple", "potato"):
            day = ((20, 98, 0),) * 16 + ((20, 60, 0),) * 8
        return {date(y, 1, 1) + timedelta(days=i): day for y in (2022, 2023, 2025, 2026) for i in range(303)}

    monkeypatch.setattr(weather, "download", lambda url: b"test-only")
    monkeypatch.setattr(weather, "parse", rows)
    assert [c["crop_id"] for c in client.get("crops").json() if c["forecast_available"]] == [
        "potato", "apple", "cucumber", "onion", "strawberry", "tomato"
    ]
    for cell in ("mo_01", "ru_28_127"):
        cal = check(client.get(f"calendar?crop_id={crop}&year=2027&cell_id={cell}"), "Calendar")
        assert cal["events"] == [] and cal["mode"] == "historical"
    body = request(cell_id="ru_28_127", crop_id=crop)
    f = check(client.post("forecast", json=body), "Forecast")
    assert f["mode"] == "historical" and f["model_version"].startswith(code + ":")
    assert f["weather_cell"] == dict(lat=node[0], lng=node[1])
    assert f["cell_id"] == body["cell_id"]
    assert f["coverage"] == dict(start=start, end=end)
    assert len(f["weeks"]) == 30
    # All 30 weekly payloads, including missing seasons, recorded on d5bd2c2.
    # The four rule-based providers have identical votes on this fixed wet input.
    expected = {
        "potato": "4d526ce520deb5c146304b096dc3f4521aad76a9d71b3d3c60f11b7d552d0944",
        "apple": "87d5b33c5f4309f190ea5f89eb067b5aaf1cd92d4bd75f8c285f840505a9c2af",
    }.get(crop, "0ce38da6065e1dbaa490b0ea7fde1ae51c5dfc7e8a2e77642669f982db61b96d")
    assert hashlib.sha256(json.dumps(f["weeks"], sort_keys=True).encode()).hexdigest() == expected
    assert f["weeks"][15]["valid"] == 4 and f["weeks"][15]["missing_years"] == [2024]
    assert all(w["valid"] == 0 for w in f["weeks"] if w["start"] > end or w["end"] < start)
    if crop not in ("potato", "apple"):
        assert all(w["hits"] == w["valid"] == 4 for w in f["weeks"])
    unconfigured = "potato" if crop == "tomato" else "tomato"
    assert error(client.post("forecast", json=request(crop_id=unconfigured)), 503) == "SOURCE_UNAVAILABLE"
    assert error(client.post("forecast", json=request(cell_id="ru_29_46")), 404) == "NOT_FOUND"
    assert error(client.get("diseases/" + f["disease_id"]), 503) == "SOURCE_UNAVAILABLE"
    monkeypatch.setattr(service, "get_provider", lambda mode: pytest.fail("Snapshot must be immutable"))
    assert check(client.post("forecast", json=body), "Forecast") == f
    assert check(client.get("forecast/" + f["forecast_id"]), "Forecast") == f
    with db.engine.connect() as conn:
        assert report.summary(conn, "historical")["forecasts"] == 1
        assert report.summary(conn, "demo")["forecasts"] == 0


def open_calendar(client, crop="potato", cell="mo_01", **params):
    return client.get("calendar", params=dict(crop_id=crop, cell_id=cell, year=2027, **params))


def test_calendar_is_reference_only_and_never_calls_weather(client, monkeypatch):
    monkeypatch.setattr(settings, "MODE", "historical")
    monkeypatch.setattr(service, "get_provider", lambda *_: pytest.fail("Weather requested"))
    crops = client.get("crops").json()
    markers = re.compile(
        r"демо(?:нстрац|[\s·-]|$)|тестов(?:ый|ые|ая|ого|ых)|\[тест\]|учебный пример|"
        r"условные (?:данные|сигналы)|\b(?:demo|mock|fixture|test_only)\b",
        re.I,
    )

    def public_copy(payload):
        assert markers.search(json.dumps(payload, ensure_ascii=False)) is None

    public_copy(crops)
    assert len(crops) == 14 and len({c["crop_id"] for c in crops}) == 14
    assert sum(c["forecast_available"] for c in crops) == 6
    for crop in crops:
        key = crop["crop_id"]
        flow = str(uuid4())
        cal = check(open_calendar(client, key, flow_id=flow), "Calendar")
        public_copy(cal)
        assert cal["flow_id"] == flow and cal["events"] == []
        assert cal == open_calendar(client, key, flow_id=flow).json()
        assert cal == open_calendar(client, key, calendar_id=cal["calendar_id"]).json()
        assert {layer["kind"] for layer in cal["layers"]} >= {
            "planting", "development", "harvest", "care", "observation"
        }
        assert cal["issues"] and not any(a["can_open_advice"] for a in cal["availability"])
        for issue in cal["issues"]:
            path = f'calendar/{cal["calendar_id"]}/issues/{issue["issue_id"]}'
            assert "advice" not in check(client.get(path), "IssueDetails")
            detail = check(client.get(path + "?advice=true"), "IssueDetails")
            public_copy(detail)
            assert detail["advice"]["products"] == []
        if not crop["forecast_available"]:
            assert crop["disease_id"] is None and not crop["forecast_issue_ids"]
            body = request(crop_id=key, calendar_id=cal["calendar_id"])
            assert error(client.post("forecast", json=body), 422) == "FORECAST_UNSUPPORTED"
    with db.engine.connect() as conn:
        assert conn.scalar(sa.select(sa.func.count()).select_from(db.calendars)) == 14
        for table in (db.forecasts, db.events):
            assert not conn.scalar(sa.select(sa.func.count()).select_from(table))


def test_dv_guide_is_separate_from_advice_and_scoped_to_the_crop(client, monkeypatch):
    from app.substance_guide import NAMES, ORGANISMS, TOPICS

    client.get("crops")
    assert "substance_guide" not in check(open_calendar(client), "Calendar")
    monkeypatch.setattr(settings, "MODE", "historical")
    monkeypatch.setattr(service, "get_provider", lambda *_: pytest.fail("Weather requested"))
    expected = {
        "apple": 10, "strawberry": 7, "potato": 11, "cucumber": 5, "tomato": 7,
        "onion": 8, "winter_garlic": 5, "zucchini": 3, "pumpkin": 7, "pepper": 5,
        "gooseberry": 9, "currant": 7, "plum": 9, "pear": 9,
    }
    guides = {}
    for crop, size in expected.items():
        payload = check(open_calendar(client, crop), "Calendar")
        rows = payload["substance_guide"]
        names = {row["name"]: row["issue_ids"] for row in rows}
        guides[crop] = names
        assert len(names) == len(rows) == size
        assert not any(a["can_open_advice"] for a in payload["availability"])
        ids = {i["issue_id"] for i in payload["issues"]}
        for item in rows:
            assert set(item) == {"name", "kind", "issue_ids"}
            assert set(item["issue_ids"]) <= ids
            assert (item["kind"] == "organism") == (item["name"] in ORGANISMS)
            assert not re.search(r"[0-9+%/]|эпин|брексил|маг-бор|фитоспорин", item["name"], re.I)
        assert {
            key: {name for name, links in names.items() if key in links}
            for key in ids if any(key in links for links in names.values())
        } == {key: set(items) for key, items in TOPICS.get(crop, {}).items()}
    assert len(set(NAMES)) == 25
    assert set().union(*guides.values()) == set(NAMES)
    assert "Trichoderma viride" in guides["cucumber"]
    assert "Азоксистробин" not in guides["cucumber"]
    assert "Малатион" in guides["strawberry"] and "Малатион" not in guides["apple"]
    assert not any(guides["tomato"].values())
    assert not guides["winter_garlic"]["Trichoderma viride"]
    assert guides["winter_garlic"]["Аверсектин С"] == ["onion_fly"]
    assert not guides["pepper"]["Trichoderma harzianum"]
    assert not guides["potato"]["Цимоксанил"]
    assert guides["potato"]["Мандипропамид"] == ["potato_blight"]
    assert set(guides["pear"]["Дифеноконазол"]) == {"pear_scab", "rust"}


def test_calendar_bound_to_visit_crop_and_location(client):
    cal = check(open_calendar(client), "Calendar")
    key = cal["calendar_id"]
    issue = f"calendar/{key}/issues/potato_blight"
    assert client.get(issue).is_success
    assert error(client.get(f"calendar/{key}/issues/apple_scab"), 404) == "NOT_FOUND"
    error(open_calendar(client, "pear", flow_id=cal["flow_id"]), 409)
    error(open_calendar(client, cell="mo_02", calendar_id=key), 409)
    for wrong in [dict(cell_id="mo_02"), dict(crop_id="apple")]:
        error(client.post("forecast", json=request(calendar_id=key, **wrong)), 422)
    body = request(calendar_id=key)
    result = check(client.post("forecast", json=body), "Forecast")
    assert result["calendar_id"] == key and len(result["availability"]) == 30
    assert result == client.get("forecast/" + result["forecast_id"]).json()
    error(client.post("forecast", json=request(request_id=body["request_id"])), 409)
    with db.engine.connect() as conn:
        raw = conn.scalar(sa.select(db.forecasts.c.result))
        assert "availability" not in raw and "calendar_id" not in raw
    client.cookies.clear()
    client.get("crops")
    error(open_calendar(client, calendar_id=key), 404)
    error(client.get(issue), 404)
    error(client.post("forecast", json=request(calendar_id=key)), 404)


def action(name, seq=1, **values):
    return dict(dict(name=name, seq=seq, tab_id=str(uuid4()), event_id=str(uuid4()), flow_id=str(uuid4()),
                     occurred_at=datetime.now(UTC).isoformat(), analytics_version=2), **values)


def pilot(client, crop="potato"):
    key = client.get("crops", headers={"X-Analytics-Version": "2"}).headers["x-visit-key"]
    client.headers["X-Visit-Key"] = key
    cal = open_calendar(client, crop, flow_id=str(uuid4())).json()
    return {k: cal[k] for k in ("calendar_id", "flow_id", "crop_id")}


def test_first_touch_and_retries(client, monkeypatch):
    monkeypatch.setenv("DACHA_UTM_SOURCE", "promo,partner")
    monkeypatch.setenv("DACHA_TRAFFIC_TYPE", "test")
    headers={"X-Utm-Source":"promo","X-Utm-Campaign":"raw-contact", "X-Device":"mobile",
             "X-Traffic-Type":"internal","X-Analytics-Version":"2"}
    first = client.get("crops",headers=headers)
    assert first.headers["x-visit-key"] != client.cookies["visit"]
    assert client.get("crops",headers={"X-Utm-Source":"other"}).headers["x-visit-key"] == first.headers["x-visit-key"]
    payload = action("landing_view")
    for event in (payload,payload,action("landing_view")):
        assert client.post("events",json=event).status_code == 204
    assert error(client.post("events",json=dict(payload,name="map_open")),409) == "EVENT_CONFLICT"
    for extra in ({"name":"interest_saved"},{"note":"tag"},{"crop_id":"potato"},{"forecast_id":None},
                  {"seq":0},{"analytics_version":1},{"occurred_at":"2026-12-11T00:00:00"},
                  {"name":"map_open","error_code":"unavailable"},{"name":"location_selected","method":"gps"},
                  {"name":"error_view","stage":"calendar","error_code":"private_message"}):
        error(client.post("events",json=dict(payload,**extra)),422)
    with db.engine.connect() as conn:
        v=conn.execute(sa.select(db.visits)).one()
        assert (v.traffic_type,v.analytics_version,v.device,v.utm_source,v.utm_medium,v.utm_campaign) == (
            "test",2,"mobile","promo","unattributed","other")
        assert conn.scalar(sa.select(sa.func.count()).select_from(db.events)) == 1
    client.cookies.clear()
    client.get("crops")
    r=client.post("events", json=action("map_open"),headers={"X-Visit-Key":first.headers["x-visit-key"]})
    assert error(r,404)=="VISIT_EXPIRED"


def test_reordered_events_validate_facts_not_arrival_order(client):
    cal = pilot(client)
    req = request(calendar_id=cal["calendar_id"])
    result = client.post("forecast",json=req).json()
    f = dict(cal,forecast_id=result["forecast_id"])
    tab = str(uuid4())
    events = [
        action("calendar_view",1,tab_id=tab,**cal,forecast_available=True),
        action("forecast_available_view",2,tab_id=tab,**cal),
        action("forecast_click",3,tab_id=tab,**cal,request_id=req["request_id"]),
        action("forecast_view",4,tab_id=tab,**f,request_id=req["request_id"]),
        action("week_open",5,tab_id=tab,**f,week_start="2027-07-12"),
        action("advice_open",6,tab_id=tab,**f,context="historical",issue_id="potato_blight",week_start="2027-07-12"),
    ]
    for item in reversed(events):
        assert client.post("events",json=item).status_code==204
    for pos,changes in [(0,{"forecast_available":False}), (0,{"flow_id":str(uuid4())}),
                        (1,{"name":"forecast_unavailable_view"}), (3,{"request_id":str(uuid4())}),
                        (4,{"week_start":"2027-07-13"}), (5,{"issue_id":"apple_scab"}),
                        (5,{"name":"product_open","advice_id":"demo","product_id":"unpublished"})]:
        error(client.post("events",json=dict(events[pos],event_id=str(uuid4()),**changes)),422)
    with db.engine.connect() as conn:
        assert conn.scalar(sa.select(sa.func.count()).select_from(db.events)) == len(events)
        assert not conn.scalar(sa.select(sa.func.count()).select_from(db.events).where(
            db.events.c.props.has_key("cell_id")))


def test_answer_outbox_version_and_late_retry(client, monkeypatch):
    from app import answers

    cal = pilot(client,"pepper")
    ctx = dict(calendar_id=cal["calendar_id"], answer_context="calendar_only",choice="interested",
               answer_request_id=str(uuid4()),expected_version=0)
    error(client.post("interest",json=dict(ctx,answer_context="result")),422)
    with monkeypatch.context() as patch:
        def down():
            raise sa.exc.TimeoutError("test")
        patch.setattr(answers,"deliver",down)
        for _ in range(2):
            assert client.post("interest",json=ctx).json()=={"saved":True,"version":1,"choice":"interested"}
        error(client.post("interest",json=dict(ctx,choice="later")),409)
        error(client.post("interest",json=dict(ctx,answer_request_id=str(uuid4()))),409)
        second=dict(ctx,answer_request_id=str(uuid4()),expected_version=1,choice="later")
        assert client.post("interest",json=second).json()["version"]==2
        retry = client.post("interest", json=ctx)
        assert retry.json() == {"saved": True, "choice": "interested", "version": 1}
        assert retry.headers["x-visit-choice"] == "later"
        assert retry.headers["x-choice-version"] == "2"
    receipt = client.get("crops").headers
    assert receipt["x-choice-version"]=="2" and receipt["x-visit-choice"]=="later"
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sum(pool.map(lambda _: answers.deliver(), range(2)))==2
    assert answers.deliver()==0
    with db.engine.connect() as conn:
        assert conn.execute(sa.select(db.interests.c.choice)).scalar_one()=="later"
        assert conn.scalar(sa.select(sa.func.count()).select_from(db.answer_history))==2
        rows=conn.execute(sa.select(db.events)).all()
        assert len(rows)==2 and all(r.name=="interest_saved" and r.crop_id=="pepper" for r in rows)


def test_answers_are_owned_and_only_supported_in_the_right_branch(client):
    cal = pilot(client)
    body = dict(calendar_id=cal["calendar_id"],answer_context="calendar_only",expected_version=0,
                choice="later",answer_request_id=str(uuid4()))
    error(client.post("interest",json=body),422)
    other=pilot(client)
    forecast=calculate(client,calendar_id=other["calendar_id"])
    body.update(forecast_id=forecast["forecast_id"],answer_context="result")
    error(client.post("interest",json=body),422)
    body.update(calendar_id=other["calendar_id"])
    assert client.post("interest",json=body).json()["version"]==1
    assert client.post("interest",json=body).json()["version"]==1
    with db.engine.connect() as conn:
        assert conn.scalar(sa.select(sa.func.count()).select_from(db.events))==1
    client.headers.pop("X-Visit-Key")
    client.cookies.clear()
    client.get("crops")
    error(client.post("interest",json=body),404)


def test_reporting_routes_are_private_and_use_the_same_schema(client, monkeypatch):
    from app import dashboard
    monkeypatch.delenv(dashboard.PASSWORD_ENV, raising=False)
    page = "https://testserver/internal/analytics"
    for path in (page, "analytics/report", "analytics/report?format=csv"):
        assert client.get(path).status_code == 404
    password = uuid4().hex
    monkeypatch.setenv(dashboard.PASSWORD_ENV, password)
    assert client.get("analytics/report").status_code == 401
    auth = ("team",password)
    r = client.get("analytics/report", auth=auth)
    assert r.status_code == 200 and "no-store" in r.headers["cache-control"]
    check(r,"ReportSnapshot")
    assert client.get(page, auth=auth).status_code==200
    assert client.get("analytics/report?format=csv",auth=auth).headers["content-type"].startswith("text/csv")
    with db.engine.connect() as conn:
        assert not conn.scalar(sa.select(sa.func.count()).select_from(db.visits))


def test_openapi_action_schema_matches_client():
    from app.telemetry import RULES
    from app.report_metrics import EVENTS
    assert set(RULES) == set(EVENTS) - {"interest_saved"}
    schema = SPEC["components"]["schemas"]["EventInputV2"]
    assert set(schema["properties"]["name"]["enum"]) == set(RULES)
    validator = Draft202012Validator(schema)
    validator.validate(action("landing_view"))
    assert not validator.is_valid(action("landing_view",crop_id="apple"))
    assert not validator.is_valid(action("interest_saved"))
    assert not validator.is_valid(action("product_open",context="historical"))
