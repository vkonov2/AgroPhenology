"""Граничные случаи четырёх погодных индикаторов. Полевое качество здесь не оценивается."""

from datetime import date, timedelta

import pytest

from app.providers import Day, weather_rules as rules

D = date(2024, 6, 10)
ONE = timedelta(days=1)
DRY = (20, 80, 0)
WET = (20, 90, 0)
YES, NO = Day(True, True), Day(False, True)


def flag(crop, before, today):
    rows = {D - ONE: before, D: today}
    return rules.daily_flags(crop, 2024, rows)[D + 2 * ONE]


def test_hutton_both_complete_days_required():
    a = ((10, 90, 0),) * 6 + (DRY,) * 18
    assert flag("tomato", a, a) == YES
    assert flag("tomato", (DRY,) + a[1:], a) == NO
    assert flag("tomato", a, a[:-1] + ((9.9, 100, 1),)) == NO


def test_downcast_hourly_windows_and_precipitation_timestamps():
    before = (DRY,) * 24
    current = (DRY,) * 2 + ((20, 96, 0),) * 4 + (DRY,) * 18
    assert flag("onion", before, current) == YES
    assert flag("onion", ((24, 60, 0),) * 24, current) == NO
    assert flag("onion", before, current[:4] + ((20, 95, 0),) + current[5:]) == NO
    for hour in range(8):
        rain = current[:hour] + ((20, 99, 0.1),) + current[hour + 1:]
        assert flag("onion", before, rain) == (NO if 3 <= hour <= 6 else YES)
    assert flag("onion", ((3, 99, 0),) * 24, ((3, 99, 0),) * 24) == NO


def test_cucumber_carries_across_midnight_rain_proxy_and_dry_break():
    before = (DRY,) * 23 + (WET,)
    assert flag("cucumber", before, ((20, 40, 0.1),) + (DRY,) * 23) == YES
    assert flag("cucumber", before, (DRY, WET) + (DRY,) * 22) == NO
    assert rules._neufeld(18, 2)
    assert not rules._neufeld(10, 2)
    assert not rules._neufeld(31, 8)


def test_bulger_flower_index_and_three_hour_break():
    # At 20°C the flower logit crosses zero between 13 and 14 wet hours.
    assert not rules._bulger(20, 13) and rules._bulger(20, 14)
    before = (DRY,) * 17 + (WET,) * 7
    for gap in range(5):
        today = ((-5, 20, 0),) * gap + (WET,) * 7 + (DRY,) * (17 - gap)
        assert flag("strawberry", before, today) == (YES if gap < 4 else NO)


@pytest.mark.parametrize("crop", rules.VERSIONS)
def test_missing_day_and_no_future_data(crop):
    hours = ((20, 98, 0),) * 24
    rows = {D - ONE: (DRY,) * 24, D: hours}
    original = rules.daily_flags(crop, 2024, rows)
    assert original[D + 2 * ONE].valid
    rows[D + ONE] = hours
    rows[D + 2 * ONE] = hours
    assert rules.daily_flags(crop, 2024, rows)[D + 2 * ONE] == original[D + 2 * ONE]
    rows[D] = hours[:-1]
    after_gap = rules.daily_flags(crop, 2024, rows)
    assert D + 2 * ONE not in after_gap
    # A short, wet start following a gap must not be treated as a known dry history.
    rows[D + ONE] = (WET,) * 2 + (DRY,) * 22
    next_day = rules.daily_flags(crop, 2024, rows).get(D + 3 * ONE)
    assert next_day is None or not next_day.valid
