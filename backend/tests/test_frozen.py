"""Small regression cases for the portable scorer. No downloads or research dependencies."""

from datetime import date, timedelta

import pytest

from app.providers import SourceUnavailable, frozen

ONE = timedelta(days=1)


def days(crop, wet, year=2024):
    """A deterministic test fixture, not an estimate of model quality."""
    if crop == "potato":
        row = dict(
            minimum_temperature_c=11.0,
            temperature_mean_c=16.0,
            relative_humidity_mean_pct=85.0 if wet else 50.0,
            high_humidity_hours=8 if wet else 0,
            precipitation_sum_mm=3.0 if wet else 0.0,
        )
    else:
        row = dict(T2M=16.0, T2M_MIN=11.0, T2M_MAX=24.0, RH2M=85.0 if wet else 50.0,
                   PRECTOTCORR=3.0 if wet else 0.0)
    start = date(year, 1, 1)
    return {start + i * ONE: row.copy() for i in range((date(year, 10, 30) - start).days)}


@pytest.mark.parametrize(("crop", "wet", "expected"), [
    # Independent references: original pandas feature builders + saved sklearn predict_proba[:, 2].
    ("potato", True, (0.11301666763669942, 0.02596843103636103, 0.026582563632574965)),
    ("potato", False, (0.0025790269525161574, 0.07715052693554159, 0.08092392592101834)),
    ("apple", True, (0.9998971831236713, 0.9999973239415368, 0.9999974880626661)),
    ("apple", False, (0.053815737607789786, 0.1302184017749951, 0.1293607323930138)),
])
def test_frozen_references(crop, wet, expected):
    rows = days(crop, wet)
    scores = frozen.daily_scores(crop, 2024, rows)
    flags = frozen.daily_flags(crop, 2024, rows)
    assert len(scores) == 210 and scores.keys() == flags.keys()
    issues = [date(2024, 6, 1), date(2024, 7, 17), date(2024, 7, 18)]
    assert [scores[d] for d in issues] == pytest.approx(expected, abs=1e-12)
    threshold = {"potato": 0.25, "apple": 0.1}[crop]
    assert all(flags[d].valid and flags[d].signal == (v >= threshold) for d, v in scores.items())


@pytest.mark.parametrize(("crop", "window", "key"), [
    ("potato", 23, "high_humidity_hours"), ("apple", 30, "T2M_MIN"),
])
def test_cutoff_gap_resumption_and_no_other_seasons(crop, window, key):
    rows = days(crop, False)
    before = frozen.daily_scores(crop, 2024, rows)
    gap = date(2024, 6, 15)
    rows[gap][key] = float("nan")
    changed = frozen.daily_scores(crop, 2024, rows)
    assert all(changed[d] == v for d, v in before.items() if d <= gap + ONE)
    assert set(before).difference(changed) == {gap + i * ONE for i in range(2, window + 2)}
    del rows[gap]
    assert frozen.daily_scores(crop, 2024, rows) == changed
    assert not frozen.daily_flags(crop, 2025, rows)


def test_hutton_smith_and_polyakov_input_dates():
    features = dict(frozen._features("potato", 2024, days("potato", True)))
    before, after = features[date(2024, 7, 17)], features[date(2024, 7, 18)]
    # July 16 is the seventh critical cutoff day after the fixed July 1 gate and warm-up.
    assert before["polyakov_fixed_july1_score"] == 0
    assert after["polyakov_fixed_july1_score"] == 1
    assert after["era_hutton_pairs_22d"] == 22
    assert after["era_smith_pairs_22d"] == 0
    assert after["era_days_since_hutton_pair_21d"] == 0


def test_apple_no_recent_proxy_is_a_trained_missing_indicator():
    rows = days("apple", False)
    wet = date(2024, 5, 1)
    rows[wet].update(RH2M=80.0, PRECTOTCORR=0.1)
    features = dict(frozen._features("apple", 2024, rows))
    assert features[wet + ONE]["scab_days_since_proxy"] is None
    assert features[wet + 2 * ONE]["scab_days_since_proxy"] == 0
    assert features[wet + 62 * ONE]["scab_days_since_proxy"] == 60
    assert features[wet + 63 * ONE]["scab_days_since_proxy"] is None


@pytest.mark.parametrize(("crop", "threshold"), [("potato", 0.25), ("apple", 0.1)])
def test_inclusive_daily_threshold_without_cooldown(monkeypatch, crop, threshold):
    d = date(2024, 7, 20)
    values = {d: threshold - 1e-8, d + ONE: threshold, d + 2 * ONE: threshold + 1e-8}
    monkeypatch.setattr(frozen, "daily_scores", lambda *_: values)
    flags = frozen.daily_flags(crop, 2024, {})
    assert [flags[issue].signal for issue in values] == [False, True, True]


def test_unknown_crop_or_damaged_weights_abstain(monkeypatch, tmp_path):
    with pytest.raises(SourceUnavailable):
        frozen.daily_scores("cucumber", 2024, {})
    path = tmp_path / "weights.json"
    path.write_bytes(frozen._WEIGHTS.read_bytes() + b" ")
    monkeypatch.setattr(frozen, "_WEIGHTS", path)
    frozen._weights.cache_clear()
    with pytest.raises(SourceUnavailable):
        frozen.model_version("apple")
