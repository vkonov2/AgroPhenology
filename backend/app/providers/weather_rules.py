"""Historical weather indicators, not trained first-registration scores.

On D use complete Moscow days through D−2. References and assumptions
about hourly intervals and leaf wetness are in PROVIDERS.md.
"""
from collections import deque
from datetime import date, timedelta
from math import exp, expm1, fsum

from . import Day, END, START

VERSIONS = {
    "tomato": "Hutton:tomato-v1",
    "onion": "DOWNCAST:sporulation-v1",
    "cucumber": "Neufeld:cucumber-v1",
    "strawberry": "Bulger:flower-v1",
}
Hour = tuple[float, float, float]  # °C, RH %, previous hour precipitation mm
Hours = tuple[Hour, ...]
HourlyRows = dict[date, Hours]
_ONE = timedelta(days=1)
_LAG = 2 * _ONE


def _hutton(hours: Hours) -> bool:
    return min(t for t, _, _ in hours) >= 10 and sum(rh >= 90 for _, rh, _ in hours) >= 6


def _downcast(previous: Hours, today: Hours) -> bool:
    # Samples at [08,20), [20,06) and [02,06). Rain at 03 covers 02–03.
    daytime = fsum(t for t, _, _ in previous[8:20]) / 12
    night = fsum(t for t, _, _ in previous[20:] + today[:6]) / 10
    return (daytime < 24 and 4 <= night <= 24
            and all(rh > 95 for _, rh, _ in today[2:6])
            and all(rain == 0 for _, _, rain in today[3:7]))


def _neufeld(t: float, w: int) -> bool:
    # Neufeld, eqs. 1.0–1.2 and table 2.5, cucumber (Straight 8), 7 DAI.
    # The severe category (>20% in the experiment) is a weather index here.
    if w < 2 or not 5 <= t <= 30:
        return False
    h = 0.59
    scale = 0.44 * (1 + h) / h ** (h / (1 + h))
    z = (t - 17.65) * 0.22
    limit = scale * exp(z / (1 + h)) / (1 + exp(z))
    return limit * -expm1(-(0.34 * w) ** 0.84) > 0.20


def _bulger(t: float, w: int) -> bool:
    # Flower index, Bulger et al. table 3, as used by MacKenzie & Peres.
    # logit >= 0 is equivalent to INF_Bu >= 0.50. Conditional on bloom.
    return 10 <= t <= 30 and -4.268 + w * (0.0294 * t - 0.0901 - 0.0000235 * t**3) >= 0


def _wet_days(crop: str, year: int, rows: HourlyRows) -> dict[date, Day]:
    flower = crop == "strawberry"
    evaluate = _bulger if flower else _neufeld
    reset = 4 if flower else 1
    wet = deque(maxlen=32 if flower else 24)
    dry = 0
    unknown_start = True
    result = {}
    # Start before the first calendar week. Episodes can span midnight.
    day = date(year, 1, 1)
    while day <= END.replace(year=year) - _LAG:
        hours = rows.get(day, ())
        key = day + _LAG
        day += _ONE
        if len(hours) != 24:
            wet.clear()
            unknown_start = True
            dry = 0
            continue
        hit = uncertain = False
        for t, rh, rain in hours:
            if rh < 90 and rain < 0.1:
                dry += 1
                if dry >= reset:
                    wet.clear()
                    unknown_start = False
                continue
            dry = 0
            wet.append(t)
            if len(wet) == wet.maxlen:
                unknown_start = False
            if unknown_start:
                # Could extend an event that started inside a gap in the archive.
                uncertain = True
            elif evaluate(fsum(wet) / len(wet), len(wet)):
                hit = True
        result[key] = Day(hit, hit or not uncertain)
    return result


def daily_flags(crop: str, year: int, rows: HourlyRows) -> dict[date, Day]:
    if crop in ("cucumber", "strawberry"):
        return _wet_days(crop, year, rows)
    if crop not in ("tomato", "onion"):
        raise KeyError(crop)
    result = {}
    day = START.replace(year=year) - _LAG
    while day <= END.replace(year=year) - _LAG:
        before, current = rows.get(day - _ONE, ()), rows.get(day, ())
        if len(before) == len(current) == 24:
            hit = (_hutton(before) and _hutton(current) if crop == "tomato"
                   else _downcast(before, current))
            result[day + _LAG] = Day(hit, True)
        day += _ONE
    return result
