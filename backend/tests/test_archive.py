"""Проверка архивов на искусственных метеорядах, без обращений к внешним сервисам."""

import gzip
import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import date, datetime, timedelta
from hashlib import sha256
from unittest.mock import MagicMock, Mock
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

import pytest

from app.providers import Day, HistoricalProvider, SourceUnavailable, aggregate, archive, weather

ERA_POINT = (56.0, 37.0)
POWER_POINT = (56.0, 36.875)


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    monkeypatch.setattr(weather, "urlopen", lambda *a, **kw: pytest.fail("Внешний запрос"))


def body(data):
    return json.dumps(data).encode()


def era(days=2):
    # Начало суток Москвы 1 июля 2024 соответствует 21:00 UTC 30 июня.
    start = datetime(2024, 6, 30, 21)
    return {
        "latitude": 56, "longitude": 37, "utc_offset_seconds": 0, "timezone": "GMT",
        "hourly_units": {
            "time": "iso8601", "temperature_2m": "°C", "relative_humidity_2m": "%", "precipitation": "mm",
        },
        "hourly": {
            "time": [(start + timedelta(hours=i)).isoformat(timespec="minutes") for i in range(days * 24)],
            "temperature_2m": [10, *([16] * 23)] * days,
            "relative_humidity_2m": ([90] * 6 + [70] * 18) * days,
            "precipitation": [2.5, *([0] * 23)] * days,
        },
    }


def power(days=2):
    dates = [(date(2024, 2, 29) + timedelta(days=i)).strftime("%Y%m%d") for i in range(days)]
    values = {"T2M": 10, "T2M_MIN": 4, "T2M_MAX": 12, "RH2M": 75, "PRECTOTCORR": 0}
    return {
        "header": {"start": "20220101", "end": "20261029", "time_standard": "UTC", "fill_value": -999},
        "geometry": {"coordinates": [36.875, 56, 120]},
        "parameters": {k: {"units": {"RH2M": "%", "PRECTOTCORR": "mm/day"}.get(k, "C")} for k in values},
        "properties": {"parameter": {k: dict.fromkeys(dates, v) for k, v in values.items()}},
    }


def test_weather_nodes_and_source_profiles():
    for crop, istra, kazan in [
        ("potato", ERA_POINT, (55.75, 49.0)), ("apple", POWER_POINT, (56.0, 48.75)),
    ]:
        assert weather.node(crop, "mo_01") == weather.node(crop, "ru_30_46") == istra
        assert weather.node(crop, "ru_28_127") == kazan
        assert weather.node(crop, "mo_02") == (55.0, 38.75)
        for invalid in ("ru_29_46", "ru_0_0", "mo_04", "ru_41_200"):
            with pytest.raises(SourceUnavailable):
                weather.node(crop, invalid)
    with pytest.raises(SourceUnavailable):
        weather.node("unknown", "mo_01")

    url = urlsplit(weather.archive_url("potato", ERA_POINT))
    assert url.hostname == "archive-api.open-meteo.com"
    assert parse_qs(url.query) == {
        "latitude": ["56.0"], "longitude": ["37.0"], "start_date": ["2021-12-31"],
        "end_date": ["2026-10-29"], "hourly": ["temperature_2m,relative_humidity_2m,precipitation"],
        "timezone": ["UTC"], "models": ["era5"], "cell_selection": ["nearest"], "elevation": ["nan"],
    }
    url = urlsplit(weather.archive_url("apple", POWER_POINT))
    assert url.hostname == "power.larc.nasa.gov"
    assert parse_qs(url.query) == {
        "latitude": ["56.0"], "longitude": ["36.875"], "start": ["20220101"], "end": ["20261029"],
        "parameters": ["T2M,T2M_MIN,T2M_MAX,RH2M,PRECTOTCORR"],
        "community": ["AG"], "time-standard": ["UTC"], "format": ["JSON"],
    }


def test_era_complete_local_day_uses_previous_utc_evening():
    data = era()
    data["hourly"]["precipitation"][24] = 10
    rows = weather.parse("potato", ERA_POINT, body(data))
    assert rows[date(2024, 7, 1)] == {
        "minimum_temperature_c": 10, "temperature_mean_c": 15.75, "high_humidity_hours": 6,
        "relative_humidity_mean_pct": 75, "precipitation_sum_mm": 2.5,
    }
    assert rows[date(2024, 7, 2)]["precipitation_sum_mm"] == 10


@pytest.mark.parametrize("field,value", [
    ("temperature_2m", None), ("relative_humidity_2m", 101), ("precipitation", -1),
    ("precipitation", True), ("temperature_2m", "12"), ("missing_hour", None),
])
def test_era_missing_or_invalid_hour_invalidates_only_its_day(field, value):
    hourly = (data := era())["hourly"]
    if field == "missing_hour":
        for a in hourly.values():
            del a[0]
    else:
        hourly[field][0] = value
    assert list(weather.parse("potato", ERA_POINT, body(data))) == [date(2024, 7, 2)]


@pytest.mark.parametrize("bad", ["point", "units", "offset", "duplicate", "cadence", "length"])
def test_era_invalid_profile_rejected(bad):
    data = era()
    if bad == "point":
        data["longitude"] += 0.25
    elif bad == "units":
        data["hourly_units"]["temperature_2m"] = "K"
    elif bad == "offset":
        data["utc_offset_seconds"] = 10800
    elif bad == "duplicate":
        data["hourly"]["time"][1] = data["hourly"]["time"][0]
    elif bad == "cadence":
        data["hourly"]["time"][0] = "2024-06-30T21:30"
    else:
        data["hourly"]["precipitation"].pop()
    with pytest.raises(SourceUnavailable):
        weather.parse("potato", ERA_POINT, body(data))


def test_power_keeps_utc_leap_day_and_real_zero_precipitation():
    data = power(6)
    series = data["properties"]["parameter"]
    series["PRECTOTCORR"]["20240301"] = -999
    series["RH2M"]["20240302"] = 110
    series["T2M_MAX"]["20240303"] = 9
    del series["T2M_MIN"]["20240304"]
    rows = weather.parse("apple", POWER_POINT, body(data))
    assert list(rows) == [date(2024, 2, 29), date(2024, 3, 5)]
    assert rows[date(2024, 2, 29)]["PRECTOTCORR"] == 0


@pytest.mark.parametrize("bad", ["point", "units", "time", "range", "empty"])
def test_power_invalid_profile_rejected(bad):
    data = power()
    if bad == "point":
        data["geometry"]["coordinates"] = list(POWER_POINT)
    elif bad == "units":
        data["parameters"]["PRECTOTCORR"]["units"] = "cm/day"
    elif bad == "time":
        data["header"]["time_standard"] = "LST"
    elif bad == "range":
        data["header"]["end"] = "20261028"
    else:
        data["properties"]["parameter"]["RH2M"] = {}
    with pytest.raises(SourceUnavailable):
        weather.parse("apple", POWER_POINT, body(data))


@pytest.mark.parametrize("bad", ["url", "status", "oversize"])
def test_download_rejects_substitution_and_oversized_body(monkeypatch, bad):
    url = weather.archive_url("potato", ERA_POINT)
    response = MagicMock()
    response.__enter__.return_value = response
    response.url = weather.archive_url("potato", (56, 38)) if bad == "url" else url
    response.status = 206 if bad == "status" else 200
    response.read.return_value = b"x" * 4_000_001 if bad == "oversize" else b"{}"
    monkeypatch.setattr(weather, "urlopen", Mock(return_value=response))
    with pytest.raises(SourceUnavailable):
        weather.download(url)


@pytest.mark.parametrize("crop,first,last", [
    ("potato", "2027-05-25", "2027-09-19"),
    ("apple", "2027-04-05", "2027-09-18"),
])
def test_unknown_outside_fitted_dates_even_if_model_returns_signals(tmp_path, monkeypatch, crop, first, last):
    payload = era() if crop == "potato" else power()
    monkeypatch.setattr(weather, "download", Mock(return_value=body(payload)))

    def always_on(_crop, year, _rows):
        return {date(year, 4, 5) + timedelta(days=i): Day(True, True) for i in range(210)}

    monkeypatch.setattr(archive.frozen, "daily_flags", always_on)
    run = archive.WeatherAdapter(crop, tmp_path, True).open("mo_01")
    assert archive.coverage(crop) == {"start": first, "end": last}
    for year, flags in run.days.items():
        assert len(flags) == 210
        for day, flag in flags.items():
            covered = first <= str(day.replace(year=2027)) <= last
            assert day.year == year and flag == Day(covered, covered)


def test_cache_shared_by_node_not_by_plot_and_no_fallback(tmp_path, monkeypatch):
    raw = body(era(42))
    get = Mock(return_value=raw)
    monkeypatch.setattr(weather, "download", get)
    adapter = archive.WeatherAdapter("potato", tmp_path, True)
    with ThreadPoolExecutor(max_workers=2) as workers:
        a, b = workers.map(adapter.open, ("mo_01", "ru_30_46"))
    assert a == b
    get.assert_called_once_with(weather.archive_url("potato", ERA_POINT))
    assert a.data_version.endswith(sha256(raw).hexdigest())
    assert a.model_version.startswith("C5-P:")
    assert a.days[2024][date(2024, 7, 24)] == Day(False, False)
    assert a.days[2024][date(2024, 7, 25)].valid
    assert all(not d.valid for d in a.days[2023].values())

    monkeypatch.setenv("WEATHER_ARCHIVE", str(tmp_path))
    monkeypatch.delenv("WEATHER_FETCH", raising=False)
    provider = HistoricalProvider(archive.configured_adapters())
    monkeypatch.setattr(archive.frozen, "daily_flags", lambda *a: pytest.fail("Повторный расчёт"))
    weeks = aggregate(provider.weekly_signals("potato", "mo_01", 2027))
    assert len(weeks) == 30
    assert weeks[16]["valid"] == 1 and weeks[16]["missing_years"] == [2022, 2023, 2025, 2026]
    assert {w["level"] for w in weeks} == {"insufficient"}
    for crop, cell in [("potato", "mo_02"), ("apple", "mo_01"), ("onion", "mo_02")]:
        with pytest.raises(SourceUnavailable):
            provider.weekly_signals(crop, cell, 2027)
    assert get.call_count == 1


def test_concurrent_era_crops_share_only_input_and_quota(tmp_path, monkeypatch):
    get = Mock(return_value=body(era(42)))
    monkeypatch.setattr(weather, "download", get)
    crops = ["tomato", "potato", "strawberry", "onion", "cucumber"]
    adapters = [archive.WeatherAdapter(c, tmp_path, True) for c in crops]
    with ThreadPoolExecutor(max_workers=5) as workers:
        runs = list(workers.map(lambda adapter: adapter.open("mo_01"), adapters))
    get.assert_called_once_with(weather.archive_url("potato", ERA_POINT))
    assert len({r.data_version for r in runs}) == 1
    assert len({r.model_version for r in runs}) == 5
    assert runs[0].days[2024][date(2024, 7, 4)] == Day(True, True)
    assert runs[3].days[2024][date(2024, 7, 4)] == Day(False, True)
    with closing(sqlite3.connect(adapters[0].path)) as db:
        assert db.execute("SELECT crop FROM attempts").fetchall() == [("potato",)]
        assert db.execute("SELECT count(*) FROM outputs").fetchone() == (5,)
    for c, run in zip(crops, runs, strict=True):
        assert archive.WeatherAdapter(c, tmp_path, False).open("mo_01") == run


@pytest.mark.parametrize("damage", ["flags", "input", "gzip"])
def test_corrupt_archive_rejected_without_download(tmp_path, monkeypatch, damage):
    get = Mock(return_value=body(power(80)))
    monkeypatch.setattr(weather, "download", get)
    adapter = archive.WeatherAdapter("apple", tmp_path, True)
    run = adapter.open("mo_01")
    assert run.model_version.startswith("O4:")
    with closing(sqlite3.connect(adapter.path)) as db, db:
        if damage == "flags":
            db.execute("UPDATE outputs SET flags = '{}'")
        else:
            # Новая версия модели должна заново прочитать и проверить исходный ряд.
            db.execute("DELETE FROM outputs")
            db.execute("UPDATE inputs SET raw=?", (gzip.compress(b"{}") if damage == "input" else b"bad",))
    with pytest.raises(SourceUnavailable):
        adapter.open("mo_01")
    assert get.call_count == 1


def test_unusable_replies_not_cached_and_attempt_limit_persists(tmp_path, monkeypatch):
    # В последнем ответе одного корректного дня недостаточно для окна признаков.
    get = Mock(side_effect=[TimeoutError(), b"bad", body(era(1)), body(era(42))])
    monkeypatch.setattr(weather, "download", get)
    clock = Mock(return_value=100000)
    monkeypatch.setattr(archive, "time", Mock(time=clock))
    for _ in range(4):
        with pytest.raises(SourceUnavailable):
            archive.WeatherAdapter("potato", tmp_path, True).open("mo_01")
    assert get.call_count == 3
    clock.return_value += 61
    assert archive.WeatherAdapter("potato", tmp_path, True).open("mo_01").days[2024]
    assert get.call_count == 4


@pytest.mark.parametrize("status", [429, 503])
def test_retry_after_blocks_new_nodes_only(tmp_path, monkeypatch, status):
    get = Mock(side_effect=[body(era(42)), HTTPError("", status, "", {"Retry-After": "180"}, None)])
    monkeypatch.setattr(weather, "download", get)
    adapter = archive.WeatherAdapter("potato", tmp_path, True)
    cached = adapter.open("mo_01")
    with pytest.raises(SourceUnavailable):
        adapter.open("mo_02")
    with pytest.raises(SourceUnavailable):
        archive.WeatherAdapter("potato", tmp_path, True).open("mo_03")
    assert get.call_count == 2
    assert adapter.open("mo_01") == cached
