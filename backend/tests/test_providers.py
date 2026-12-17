import json
import shutil
from datetime import date, timedelta
from xml.etree import ElementTree

import jsonschema
import pytest

from app.content import DISEASES, MEDIA_DIR
from app.grid import valid_grid_cell
from app.providers import (
    FIXTURES,
    MONDAYS,
    SEASONS,
    Day,
    FixtureProvider,
    HistoricalProvider,
    SourceUnavailable,
    aggregate,
    get_provider,
    level,
    season_vote,
)


@pytest.mark.parametrize(("hits", "valid", "expected"), [
    (0, 0, "insufficient"), (2, 2, "insufficient"),
    (0, 5, "none"), (1, 3, "rare"), (2, 5, "recurring"),
    (3, 4, "recurring"), (4, 5, "frequent"), (3, 3, "frequent"),
])
def test_quality_boundaries(hits, valid, expected):
    assert level(hits, valid) == expected


def test_grid_domain_and_legacy_locations():
    for cell in ("ru_0_200", "ru_40_0", "ru_40_200", "ru_28_51", "ru_28_127"):
        assert valid_grid_cell(cell)
    for cell in (
        "ru_0_0", "ru_20_0",  # В прямоугольнике, но за пределами РФ.
        "ru_41_101", "ru_13_201", "ru_1_02", "ru_02_60", "ru_0_-1", "ru_1_5_1",
        "ru_29_46", "ru_21_58", "ru_33_50", "mo_01", "unknown",
    ):
        assert not valid_grid_cell(cell)


def test_all_demo_pairs_and_full_example():
    crops = json.loads((FIXTURES / "crops.json").read_text())
    cells = json.loads((FIXTURES / "locations.json").read_text())
    demo = get_provider("demo")
    for crop in crops:
        for cell in cells:
            weekly = demo.weekly_signals(crop["crop_id"], cell["cell_id"], 2027)
            assert (weekly.model_version, weekly.data_version) == ("fixture-v1", "demo-v1")
            assert len(weekly.weeks) == 30
            assert all(list(votes) == list(SEASONS) for votes in weekly.weeks.values())
            weeks = aggregate(weekly)
            assert weeks[0]["start"] == "2027-04-05" and weeks[-1]["end"] == "2027-10-31"
    expected = json.loads((FIXTURES.parent / "examples/forecast.response.json").read_text())
    assert aggregate(demo.weekly_signals("potato", "mo_01", 2027)) == expected["weeks"]


@pytest.mark.parametrize("problem", ["duplicate", "typo", "off_week", "truncated", "missing"])
def test_invalid_source_never_turns_into_a_negative_forecast(tmp_path, problem):
    shutil.copytree(FIXTURES, tmp_path, dirs_exist_ok=True)
    path = tmp_path / "signals.json"
    data = json.loads(path.read_text())
    row = data["rows"][0]
    if problem == "duplicate":
        data["rows"].append(row)
    elif problem == "typo":
        row["masks"][0] = "0110x"
    elif problem == "off_week":
        row["first_monday"] = "2027-07-06"
    elif problem == "truncated":
        row["masks"].pop()
    elif problem == "missing":
        data["rows"].pop(0)
    path.write_text(json.dumps(data))
    with pytest.raises(SourceUnavailable):
        FixtureProvider(tmp_path).weekly_signals(row["crop_id"], row["cell_id"], 2027)


class Archive:
    timezone = "Europe/Moscow"
    model_version = "test-model"
    data_version = "test-days"

    def __init__(self, daily):
        self.daily = daily
        self.calls = []

    def open(self, cell_id):
        if cell_id != "test_cell":
            raise FileNotFoundError(cell_id)
        return self

    def daily_flags(self, season):
        self.calls.append(season)
        return self.daily.get(season, {})


def test_historical_provider_checks_source_and_does_not_fall_back():
    with pytest.raises(SourceUnavailable):
        get_provider("historical").weekly_signals("potato", "mo_01", 2027)
    archive = Archive({})
    service = HistoricalProvider({"potato": archive})
    with pytest.raises(SourceUnavailable):
        service.weekly_signals("potato", "unknown", 2027)
    archive.timezone = "UTC"
    with pytest.raises(SourceUnavailable):
        service.weekly_signals("potato", "test_cell", 2027)


def test_anniversary_dates_across_months_and_one_vote_per_season():
    archive = Archive({
        2022: {date(2022, 7, 26): Day(True, True), date(2022, 7, 30): Day(True, True)},
        2023: {date(2023, 7, 31): Day(True, False)},
        2024: {date(2024, 8, 1): Day(True, True)},
        2025: {date(2025, 7, 26) + timedelta(days=i): Day(False, True) for i in range(7)},
        2026: {date(2026, 7, 26) + timedelta(days=i): Day(False, True) for i in range(6)},
    })
    results = HistoricalProvider({"potato": archive}).weekly_signals("potato", "test_cell", 2027)
    assert archive.calls == list(SEASONS)
    assert (results.model_version, results.data_version) == ("test-model", "test-days")
    assert aggregate(results)[16] == {
        "start": "2027-07-26", "end": "2027-08-01", "hits": 2, "valid": 3,
        "hit_years": [2022, 2024], "missing_years": [2023, 2026], "level": "recurring",
    }
    # An ISO-week match or day-of-year match would include a different date.
    assert season_vote(date(2027, 3, 1), 2024, {date(2024, 2, 29): Day(True, True)}) is None
    assert season_vote(date(2027, 3, 1), 2024, {date(2024, 3, 7): Day(True, True)}) is True


@pytest.mark.parametrize(("years", "missing_last_day", "expected_levels"), [
    ([], False, {"insufficient"}),
    (SEASONS, False, {"none"}),
    (SEASONS[:3], True, {"none", "insufficient"}),
])
def test_no_positive_weeks(years, missing_last_day, expected_levels):
    daily = {}
    for year in years:
        count = len(MONDAYS) * 7 - int(missing_last_day)
        daily[year] = {date(year, 4, 5) + timedelta(days=i): Day(False, True)
                       for i in range(count)}
    service = HistoricalProvider({"apple": Archive(daily)})
    weeks = aggregate(service.weekly_signals("apple", "test_cell", 2027))
    assert {w["level"] for w in weeks} == expected_levels
    assert all(w["hits"] == 0 for w in weeks)
    assert weeks[0]["valid"] == len(years)
    assert weeks[-1]["valid"] == (0 if missing_last_day else len(years))


def test_demo_cards_match_contract_and_are_local():
    schema = json.loads((FIXTURES.parent / "openapi.json").read_text())["components"]["schemas"]
    crops = json.loads((FIXTURES / "crops.json").read_text())
    assert {card["disease_id"] for card in DISEASES} == {crop["disease_id"] for crop in crops}
    for card in DISEASES:
        jsonschema.validate(card, schema["Disease"])
        assert card["status"] == "demo"
        assert 2 <= len(card["symptoms"]) <= 4
        assert card["sources"] and card["sources"][0].startswith("https://")
        [media] = card["media"]
        assert "Иллюстрация" in media["credit"]
        assert media["src"] == f"/media/diseases/{card['disease_id']}.svg"
        svg = ElementTree.parse(MEDIA_DIR / media["src"].split("/")[-1])
        assert svg.getroot().get("viewBox") == "0 0 360 200"
        assert all(node.get("href", "#").startswith("#") for node in svg.iter())
