"""Frozen first-registration scores for the local weather archive.

Each key is the date of the decision. The target is the first registration
3–10 days later. A flag is a threshold crossing or continued exceedance, not
a notification. Missing weather produces no decision. No cooldown is applied.
"""
import json
from collections.abc import Iterator
from datetime import date, timedelta
from functools import lru_cache
from hashlib import sha256
from itertools import pairwise
from math import cos, exp, fsum, isfinite, pi, sin
from pathlib import Path

from . import Day, SourceUnavailable

_WEIGHTS = Path(__file__).with_name("weights.json")
_SHA256 = "47b9e94897008e76a002af78f110c61c8b9c086584718e8a0284116abadf7493"
_ONE = timedelta(days=1)
_LAG = timedelta(days=2)
Rows = dict[date, dict[str, float]]
Features = dict[str, float | None]
_ERA = (
    "temperature_mean_c", "minimum_temperature_c", "relative_humidity_mean_pct",
    "precipitation_sum_mm", "high_humidity_hours",
)
_NASA = ("T2M", "T2M_MIN", "T2M_MAX", "RH2M", "PRECTOTCORR")


@lru_cache(maxsize=1)
def _weights() -> dict:
    try:
        raw = _WEIGHTS.read_bytes()
    except OSError as exc:
        raise SourceUnavailable("Missing frozen model weights") from exc
    if sha256(raw).hexdigest() != _SHA256:
        raise SourceUnavailable("Frozen model weights or thresholds changed")
    return json.loads(raw)


def _model(crop_id: str) -> dict:
    try:
        return _weights()[crop_id]
    except KeyError as exc:
        raise SourceUnavailable("No frozen weather model for this crop") from exc


def model_version(crop_id: str) -> str:
    m = _model(crop_id)
    return f"{m['code']}:{m['fold']}:{m['model_sha256'][:12]}"


def _score(m: dict, features: Features) -> float:
    # Exported SimpleImputer (median + learned indicators), StandardScaler,
    # multinomial logistic regression. Class 2 = actionable, see early_warning_models.
    raw = [features[k] for k in m["features"]]
    values = [v if v is not None else a for v, a in zip(raw, m["median"], strict=True)]
    values.extend(float(raw[i] is None) for i in m["indicators"])
    z = [(v - u) / s for v, u, s in zip(values, m["mean"], m["scale"], strict=True)]
    logits = [
        intercept + fsum(x * w for x, w in zip(z, weights, strict=True))
        for intercept, weights in zip(m["intercept"], m["coef"], strict=True)
    ]
    peak = max(logits)
    return exp(logits[2] - peak) / fsum(exp(y - peak) for y in logits)


def _history(season: int, rows: Rows, keys: tuple[str, ...], window: int):
    """Read complete daily summaries in date order. A gap breaks every rolling window."""
    history: list[dict[str, float]] = []
    day = date(season, 1, 1)
    last = date(season, 10, 31) - _LAG
    while day <= last:
        row = rows.get(day)
        if row is None or not all(
            isinstance(row.get(k), (int, float)) and isfinite(row[k]) for k in keys
        ):
            history.clear()
        else:
            history.append(row)
            if len(history) > window:
                history.pop(0)
        yield day, history
        day += _ONE


def _era_episodes(season: int, rows: Rows) -> Iterator[tuple[date, Features]]:
    """Port of early_warning_core._episode_features plus the fixed-date ablation."""
    run = 0
    for day, history in _history(season, rows, _ERA, 23):
        if len(history) < 10:
            run = 0
            continue
        tail = history[-10:]
        t = fsum(r["temperature_mean_c"] for r in tail) / 10
        h = fsum(r["relative_humidity_mean_pct"] for r in tail) / 10
        p = fsum(r["precipitation_sum_mm"] for r in tail)
        run = run + 1 if 13 <= t <= 20 and h >= 75 and p >= 20 else 0
        # A 22-day pair count also needs the day just before that window.
        if len(history) < 23:
            continue
        features: Features = {}
        humidity = [r["high_humidity_hours"] for r in history]
        wet = [r["relative_humidity_mean_pct"] >= 75 and r["precipitation_sum_mm"] >= 0.1
               for r in history]
        for kind, hours in (("hutton", 6), ("smith", 11)):
            passed = [r["minimum_temperature_c"] >= 10 and n >= hours
                      for r, n in zip(history, humidity, strict=True)]
            pairs = [a and b for a, b in pairwise(passed)]
            for n in (7, 14, 22):
                features[f"era_{kind}_pass_days_{n}d"] = sum(passed[-n:])
                features[f"era_{kind}_pairs_{n}d"] = sum(pairs[-n:])
            if kind == "hutton":
                features["era_days_since_hutton_pair_21d"] = next(
                    (i for i, pair in enumerate(reversed(pairs)) if pair), 22
                )
        for n in (7, 14):
            features[f"era_high_humidity_hours_{n}d"] = sum(humidity[-n:])
            features[f"era_wet_days_{n}d"] = sum(wet[-n:])
        features.update(
            era_dry_break_days_7d=7 - sum(wet[-7:]),
            era_polyakov_t10_c=t, era_polyakov_rh10_pct=h, era_polyakov_p10_mm=p,
            era_polyakov_temp_lower_margin=t - 13, era_polyakov_temp_upper_margin=20 - t,
            era_polyakov_rh_margin=h - 75, era_polyakov_rain_margin=p - 20,
            era_polyakov_critical_run_days=run,
            # Original convention: 1 July activation, first 10-day window on 10 July,
            # six elapsed days of persistence. This is not an observed plant stage.
            polyakov_fixed_july1_score=float(day >= date(season, 7, 16) and run >= 7),
        )
        yield day, features


def _nasa_episodes(season: int, rows: Rows) -> Iterator[tuple[date, Features]]:
    """Apple O4, matching target_early_warning_core.build_nasa_features."""
    last_wet = None
    run = 0
    humid: list[bool] = []
    wet: list[bool] = []
    for day, history in _history(season, rows, _NASA, 30):
        if not history:
            run = 0
            humid.clear()
            wet.clear()
            continue
        r = history[-1]
        humid.append(5 <= r["T2M"] <= 25 and r["RH2M"] >= 80)
        wet.append(humid[-1] and r["PRECTOTCORR"] >= 0.1)
        run = run + 1 if wet[-1] else 0
        if wet[-1]:
            last_wet = day
        if len(history) < 30:
            continue
        features: Features = {}
        for n in (7, 14, 30):
            tail = history[-n:]
            f = f"_{n}d"
            features["nasa_tmean" + f] = fsum(r["T2M"] for r in tail) / n
            features["nasa_tmin" + f] = min(r["T2M_MIN"] for r in tail)
            features["nasa_tmax" + f] = max(r["T2M_MAX"] for r in tail)
            features["nasa_rhmean" + f] = fsum(r["RH2M"] for r in tail) / n
            features["nasa_rain" + f] = fsum(r["PRECTOTCORR"] for r in tail)
            features["nasa_rain_days" + f] = sum(r["PRECTOTCORR"] >= 0.1 for r in tail)
            features["nasa_active_temperature_sum" + f] = fsum(r["T2M"] for r in tail if r["T2M"] > 10)
        for n in (3, 7, 14):
            features[f"scab_warm_wet_proxy_days_{n}d"] = sum(wet[-n:])
        for n in (7, 14):
            features[f"scab_warm_humid_days_{n}d"] = sum(humid[-n:])
        for n in (3, 7):
            features[f"scab_rain_sum_{n}d"] = fsum(r["PRECTOTCORR"] for r in history[-n:])
        features["scab_proxy_current_run_days"] = run
        # No recent proxy is an imputed state learned by O4, not missing daily weather.
        since = (day - last_wet).days if last_wet else None
        features["scab_days_since_proxy"] = since if since is not None and since <= 60 else None
        yield day, features


def _features(crop_id: str, season: int, rows: Rows) -> Iterator[tuple[date, Features]]:
    build = _era_episodes if crop_id == "potato" else _nasa_episodes
    start = date(season, 4, 5)
    for cutoff, features in build(season, rows):
        issue = cutoff + _LAG
        if issue < start:
            continue
        doy = issue.timetuple().tm_yday
        for k in (1, 2):
            angle = 2 * pi * k * doy / 365.25
            features[f"doy_sin{k}"] = sin(angle)
            features[f"doy_cos{k}"] = cos(angle)
        yield issue, features


def daily_scores(crop_id: str, season: int, rows: Rows) -> dict[date, float]:
    m = _model(crop_id)
    return {issue: _score(m, f) for issue, f in _features(crop_id, season, rows)}


def daily_flags(crop_id: str, season: int, rows: Rows) -> dict[date, Day]:
    threshold = _model(crop_id)["threshold"]
    return {issue: Day(value >= threshold, True)
            for issue, value in daily_scores(crop_id, season, rows).items()}
