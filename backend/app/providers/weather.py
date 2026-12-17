"""Historical inputs. Only public weather-grid nodes, never a browser IP or plot coordinates."""

import json
import math
from datetime import date, datetime, timedelta
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from ..grid import center
from . import SEASONS, SourceUnavailable, weather_rules

ERA = "https://archive-api.open-meteo.com/v1/archive"
POWER = "https://power.larc.nasa.gov/api/temporal/daily/point"
ERA_UNITS = {"temperature_2m": "°C", "relative_humidity_2m": "%", "precipitation": "mm"}
POWER_UNITS = {"T2M": "C", "T2M_MIN": "C", "T2M_MAX": "C", "RH2M": "%", "PRECTOTCORR": "mm/day"}
ERA_CROPS = ("potato", *weather_rules.VERSIONS)
PRODUCTS = {**dict.fromkeys(ERA_CROPS, "era5-msk-v1"), "apple": "power-ag-utc-v1"}
FIRST = date(SEASONS[0], 1, 1)
LAST = date(SEASONS[-1], 10, 29)  # cutoff for the last day of issue
HOUR = timedelta(hours=1)
DAY = timedelta(days=1)
Rows = dict[date, dict[str, float]]


def node(crop: str, cell: str) -> tuple[float, float]:
    lat, lng = center(cell)
    if crop in ERA_CROPS:
        return round(lat * 4) / 4, round(lng * 4) / 4
    if crop == "apple":
        return round(lat * 2) / 2, round(lng / 0.625) * 0.625
    raise SourceUnavailable("Неизвестная модель")


def archive_url(crop: str, point: tuple[float, float]) -> str:
    lat, lng = point
    if crop in ERA_CROPS:
        # Same grid and archive request for all five ERA5 models.
        return ERA + "?" + urlencode(dict(
            latitude=lat, longitude=lng, start_date=FIRST - DAY, end_date=LAST,
            hourly=",".join(ERA_UNITS), models="era5", timezone="UTC",
            cell_selection="nearest", elevation="nan",
        ))
    if crop == "apple":
        return POWER + "?" + urlencode(dict(
            latitude=lat, longitude=lng, start=FIRST.strftime("%Y%m%d"), end=LAST.strftime("%Y%m%d"),
            parameters=",".join(POWER_UNITS), community="AG", format="JSON", **{"time-standard": "UTC"},
        ))
    raise SourceUnavailable("Неизвестный архив")


def download(url: str) -> bytes:
    request = Request(url, headers={"Accept": "application/json", "User-Agent": "AgroPhenology-Research/1"})
    with urlopen(request, timeout=20) as response:
        if response.status != 200 or response.url != url:
            raise SourceUnavailable("Неверный источник")
        data = response.read(4_000_001)
        if len(data) > 4_000_000:
            raise SourceUnavailable("Неожиданный объём архива")
        return data


def _number(value, lower: float, upper: float) -> bool:
    return type(value) in (float, int) and math.isfinite(value) and lower <= value <= upper


def _era(data: dict, point: tuple[float, float], hourly_only: bool) -> Rows | weather_rules.HourlyRows:
    if ((data["latitude"], data["longitude"]) != point or data["utc_offset_seconds"] != 0
            or data["timezone"] not in ("GMT", "UTC")
            or data["hourly_units"] != {"time": "iso8601", **ERA_UNITS}):
        raise SourceUnavailable("Проверьте узел, часовой пояс и единицы ERA5")
    hourly = data["hourly"]
    times = hourly["time"]
    temperature, humidity, precipitation = (hourly[k] for k in ERA_UNITS)
    if not all(isinstance(a, list) and len(a) == len(times) for a in
               (times, temperature, humidity, precipitation)):
        raise SourceUnavailable("Несовпадение длины рядов")
    # Civil site dates are Moscow time throughout the five seasons (UTC+03:00).
    # Reject duplicates and wrong cadence, leave missing hours as missing days.
    offset = 3 * HOUR
    rows = {}
    previous = None
    current_day = None
    hours = []
    for stamp, t, rh, pr in zip(times, temperature, humidity, precipitation, strict=True):
        utc = datetime.fromisoformat(stamp)
        if (utc.tzinfo is not None or utc.minute or utc.second or utc.microsecond
                or not FIRST - DAY <= utc.date() <= LAST or previous is not None and utc <= previous):
            raise SourceUnavailable("Неверная временная ось ERA5")
        previous = utc
        local = utc + offset
        if current_day != local.date():
            current_day = local.date()
            hours = []
        if not FIRST <= local.date() <= LAST:
            continue
        if _number(t, -60, 60) and _number(rh, 0, 100) and _number(pr, 0, 1000):
            hours.append((t, rh, pr))
        if local.hour == 23 and len(hours) == 24:
            if hourly_only:
                rows[local.date()] = tuple(hours)
                continue
            ts, rhs, rain = zip(*hours, strict=True)
            rows[local.date()] = {
                "temperature_mean_c": math.fsum(ts) / 24,
                "minimum_temperature_c": min(ts),
                "relative_humidity_mean_pct": math.fsum(rhs) / 24,
                "precipitation_sum_mm": math.fsum(rain),
                "high_humidity_hours": sum(h >= 90 for h in rhs),
            }
    return rows


def _power(data: dict, point: tuple[float, float]) -> Rows:
    header = data["header"]
    coordinates = data["geometry"]["coordinates"]
    if (tuple(coordinates[:2]) != point[::-1] or header["time_standard"] != "UTC"
            or header["start"] != FIRST.strftime("%Y%m%d") or header["end"] != LAST.strftime("%Y%m%d")
            or any(data["parameters"][k]["units"] != unit for k, unit in POWER_UNITS.items())):
        raise SourceUnavailable("Проверьте узел, часовой пояс и единицы POWER")
    series = data["properties"]["parameter"]
    rows = {}
    # Daily UTC values are used as in the training pipeline, without shifting to local solar time.
    for n in range((LAST - FIRST).days + 1):
        d = FIRST + n * DAY
        key = d.strftime("%Y%m%d")
        vals = {k: series[k].get(key) for k in POWER_UNITS}
        if any(v is None or v == header["fill_value"] for v in vals.values()):
            continue
        if (all(_number(vals[k], -80, 65) for k in ("T2M", "T2M_MIN", "T2M_MAX"))
                and vals["T2M_MIN"] <= vals["T2M"] <= vals["T2M_MAX"]
                and _number(vals["RH2M"], 0, 100) and _number(vals["PRECTOTCORR"], 0, 2000)):
            rows[d] = vals
    return rows


def parse(crop: str, point: tuple[float, float], raw: bytes) -> Rows | weather_rules.HourlyRows:
    try:
        data = json.loads(raw)
        if crop in ERA_CROPS:
            rows = _era(data, point, crop in weather_rules.VERSIONS)
        elif crop == "apple":
            rows = _power(data, point)
        else:
            raise SourceUnavailable("Неизвестная модель")
    except (KeyError, IndexError, AttributeError, TypeError, ValueError, OverflowError) as exc:
        raise SourceUnavailable("Недействительный архив погоды") from exc
    if not rows:
        raise SourceUnavailable("Нет пригодных метеоданных")
    return rows
