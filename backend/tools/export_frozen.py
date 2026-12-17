"""Export audited coefficients and check historical replay without training.

From the project root, with the research Python environment:
    .venv/bin/python backend/tools/export_frozen.py --write
    .venv/bin/python backend/tools/export_frozen.py --check
    .venv/bin/python backend/tools/export_frozen.py --check --weather-dir PATH --cell-id mo_01

The deployment uses only weights.json. It never loads pickles, private field
records, research parquet files or the training environment.
"""
import argparse
import csv
import json
import sys
from hashlib import sha256
from io import BytesIO, StringIO
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "backend/app/providers/weights.json"
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "src")]
LATE = ROOT / "results/late_blight_early_warning"
VAAD = ROOT / "docs/extra/vaad_pipeline_repro_20260905"
# The newest compatible saved models, irrespective of their outer scores.
SPECS = {
    "potato": (
        LATE / "20260915_post_backfill_models_v3/polyakov_ablation",
        "c39a1d83eead84bacb0db18dcfb37a2047b00e77babef8633adc7fae17412717",
        "models/test_2025_C5_P.joblib", "C5-P", "test_2025"
    ),
    "apple": (
        ROOT / "results/apple_scab_early_warning/20260920_first_cycle_v5",
        "6a3b5597f55ddddf9c0613d0dcc87efe10075dfc42488d20c7af4f264a3217a4",
        "models/test_2026_partial/O4.joblib", "O4", "test_2026_partial"
    ),
}


def verified(path, expected):
    data = path.read_bytes()
    digest = expected["sha256"] if isinstance(expected, dict) else expected
    if sha256(data).hexdigest() != digest:
        raise ValueError(f"SHA-256 mismatch: {path.name}")
    return data


def export(crop):
    run, expected, filename, code, fold = SPECS[crop]
    manifest = json.loads(verified(run / "execution_manifest.json", expected))
    if manifest["status"] != "complete":
        raise ValueError("Incomplete research run")
    outputs = manifest["output_hashes"]
    policy = verified(run / "policy_selection.csv", outputs["policy_selection.csv"])
    selected, = (row for row in csv.DictReader(StringIO(policy.decode()))
                 if row["model_code"] == code and row["fold_id"] == fold
                 and row.get("evaluation_scope", "service_calendar") == "service_calendar")
    # Pin the manifest and check the exact byte string before loading trusted local joblibs.
    data = verified(run / filename, outputs[filename])
    model = joblib.load(BytesIO(data))
    if list(model.named_steps) != ["simpleimputer", "standardscaler", "logisticregression"]:
        raise ValueError("Unexpected pipeline")
    if model.classes_.tolist() != [0, 1, 2] or not model[0].add_indicator:
        raise ValueError("Unexpected class mapping or preprocessing")
    weights = {
        "code": code, "fold": fold, "model_sha256": sha256(data).hexdigest(),
        "manifest_sha256": expected, "policy_sha256": sha256(policy).hexdigest(),
        "threshold": float(selected["threshold"]),
        "features": model.feature_names_in_.tolist(),
        "median": model[0].statistics_.tolist(),
        "indicators": model[0].indicator_.features_.tolist(),
        "mean": model[1].mean_.tolist(), "scale": model[1].scale_.tolist(),
        "coef": model[2].coef_.tolist(), "intercept": model[2].intercept_.tolist(),
    }
    return weights, model, manifest


def reference_data(crop, manifest):
    """Load only the manifest-authenticated research weather and model inputs."""
    run = SPECS[crop][0]
    inputs = {Path(k).name: digest for k, digest in manifest["input_hashes"].items()}
    nasa = VAAD / "frozen_external/nasa_daily.parquet"
    if crop == "apple":
        for module in ("target_early_warning_core", "target_early_warning_models"):
            name = f"src/agro_phenology/{module}.py"
            verified(ROOT / name, manifest["source_hashes"][name])
        decisions = run / "daily_decisions.parquet"
        return (
            pd.read_parquet(BytesIO(verified(nasa, inputs["nasa_daily"]))),
            pd.read_parquet(BytesIO(verified(decisions, manifest["output_hashes"][decisions.name]))),
            "nasa_cell", "target_feature_weather_complete"
        )

    era = LATE / "20260915_era5_hutton_backfill_v1/era5_potato_daily_extended.parquet"
    original = LATE / "20260910_first_cycle_v3"
    snapshot = VAAD / "project/src/agro_phenology/late_blight.py"
    for path in (era, snapshot, nasa, nasa.with_name("nasa_coordinate_mapping.parquet"),
                 original / "daily_decisions.parquet", original / "evaluation_contract.json"):
        verified(path, inputs[path.name])
    # Pin the feature builders used by this check, excluding unrelated training pipelines.
    for module in ("early_warning_core", "polyakov_feature_ablation", "polyakov_fixed_date_experiment"):
        name = f"src/agro_phenology/{module}.py"
        verified(ROOT / name, manifest["source_hashes"][name])
    from agro_phenology.polyakov_feature_ablation import prepare_ablation_matrix

    frame, _ = prepare_ablation_matrix(
        v3_dir=original, extended_era_path=era, snapshot_late_blight_path=snapshot,
        contract=json.loads((original / "evaluation_contract.json").read_bytes())
    )
    return pd.read_parquet(era), frame, "weather_cell", "episode_weather_complete"


def verify_support(crop, manifest, decisions):
    """Check empirical bounds on the exact training rows of the selected fold."""
    from app.providers.archive import TRAIN_DATES

    run, _, _, _, fold = SPECS[crop]
    if crop == "potato":
        from agro_phenology.polyakov_feature_ablation import shared_training_mask

        name = "fold_audit.csv"
        data = verified(run / name, manifest["output_hashes"][name])
        row, = (r for r in csv.DictReader(StringIO(data.decode())) if r["fold_id"] == fold)
        years = [int(row["train_year_start"]), int(row["train_year_end"])]
        train = decisions.loc[shared_training_mask(decisions, years)]
        expected = int(row["shared_train_rows"])
    else:
        from agro_phenology.target_early_warning_models import _training_rows

        name = "split_manifest.json"
        folds = json.loads(verified(run / name, manifest["output_hashes"][name]))
        row, = (r for r in folds if r["id"] == fold)
        years = row["train_years"]
        train = _training_rows(decisions, years)
        name = "training_audit.csv"
        data = verified(run / name, manifest["output_hashes"][name])
        audit, = (r for r in csv.DictReader(StringIO(data.decode())) if r["fold_id"] == fold)
        expected = int(audit["train_rows"])
    md = train.issue_date.dt.strftime("%m-%d")
    bounds = (md.min(), md.max())
    if len(train) != expected or TRAIN_DATES[crop] != bounds:
        raise AssertionError(f"Wrong training support: {crop} {len(train)} {bounds}")
    print(f"{crop} | train={years[0]}–{years[1]}, rows={len(train)}, "
          f"first={bounds[0]}, last={bounds[1]}, distinct dates={md.nunique()}")


def verify_replay(crop, weights, model, manifest):
    """Verify weather-to-score parity, reporting only counts and absolute errors."""
    from app.providers.frozen import _features, daily_flags, daily_scores
    weather, decisions, cell, available = reference_data(crop, manifest)
    verify_support(crop, manifest, decisions)
    md = decisions.issue_date.dt.strftime("%m%d")
    decisions = decisions.loc[
        decisions.season.between(2022, 2026) & md.between("0405", "1031")
    ].copy()
    weather = weather.loc[weather.date.dt.year.between(2022, 2026)].copy()
    if crop == "potato":
        weather = weather.loc[weather.accepted]
    rows = []
    for (location, year), daily in weather.groupby([cell, weather.date.dt.year]):
        fields = daily.set_index(daily.date.dt.date).to_dict("index")
        scores = daily_scores(crop, int(year), fields)
        flags = daily_flags(crop, int(year), fields)
        for issue, features in _features(crop, int(year), fields):
            if not flags[issue].valid:
                raise AssertionError("Invalid score emitted")
            rows.append({cell: location, "issue_date": pd.Timestamp(issue), "value": scores[issue],
                         "flag": flags[issue].signal, **features})
    names = weights["features"]
    joined = decisions.merge(pd.DataFrame(rows), on=[cell, "issue_date"], how="left",
                             suffixes=("", "_port"), validate="many_to_one")
    complete = joined[available]
    if not complete.equals(joined.value.notna()) or not complete.any():
        raise AssertionError("Weather coverage differs from original pipeline")
    original = joined.loc[complete, names]
    port = joined.loc[complete, [k + "_port" for k in names]].to_numpy(dtype=float)
    expected = original.to_numpy(dtype=float)
    if not np.allclose(port, expected, atol=1e-10, rtol=0, equal_nan=True):
        bad = ~np.isclose(port, expected, atol=1e-10, rtol=0, equal_nan=True)
        raise AssertionError(f"Feature drift: {[(k, int(n)) for k, n in zip(names, bad.sum(axis=0)) if n]}")
    scores = model.predict_proba(original)[:, 2]
    actual = joined.loc[complete, "value"].to_numpy()
    np.testing.assert_allclose(actual, scores, atol=1e-12, rtol=0)
    np.testing.assert_array_equal(joined.loc[complete, "flag"], scores >= weights["threshold"])
    # Also compare to the original research predictions, restricted to days where
    # this exact model actually made a decision before its first-event stop.
    path = SPECS[crop][0] / "predictions.parquet"
    saved = pd.read_parquet(BytesIO(verified(path, manifest["output_hashes"][path.name])))
    saved = saved.loc[
        (saved.model_code == weights["code"]) & (saved.fold_id == weights["fold"])
        & (saved.evaluation_scope == "service_calendar") & saved.score.notna()
    ]
    keys = ["field_season", "issue_date"]
    paired = saved.merge(joined[keys + ["value"]], on=keys, how="left", validate="one_to_one")
    if paired.empty:
        raise AssertionError("No saved predictions for comparison")
    np.testing.assert_allclose(paired.value, paired.score, atol=1e-12, rtol=0)
    print(f"{crop} | field-days={len(joined)}, computed={len(port)}, "
          f"max feature error={np.nanmax(abs(port-expected)):.3g}, "
          f"max score error={max(abs(actual-scores)):.3g}, flag mismatches=0, "
          f"original stored scores={len(paired)}, max saved score error="
          f"{max(abs(paired.value-paired.score)):.3g}")


def verify_site(crop, weights, model, directory, cell):
    """Compare site daily features and scores to the research pipelines, before date masking."""
    from agro_phenology.early_warning_core import _episode_features
    from agro_phenology.polyakov_fixed_date_experiment import build_fixed_polyakov_scores
    from agro_phenology.target_early_warning_core import build_nasa_features
    from app.providers import END, SEASONS, START, frozen, weather

    raw = (directory / f"{crop}.json").read_bytes()
    rows = weather.parse(crop, weather.node(crop, cell), raw)
    frame = pd.DataFrame.from_dict(rows, orient="index").rename_axis("date").reset_index()
    frame["date"] = pd.to_datetime(frame.date)
    reference = []
    actual = {}
    scores = {}
    for y in SEASONS:
        data = frame.loc[frame.date.dt.year == y].copy()
        if crop == "apple":
            f = build_nasa_features(data.assign(nasa_cell="node"))
        else:
            passed = data.minimum_temperature_c.ge(10) & data.high_humidity_hours.ge(6)
            data["day_status"] = np.where(passed, "pass", "fail")
            data["accepted"] = True
            data["weather_cell"] = "node"
            f = _episode_features(data)
        f["issue_date"] = f.pop("cutoff_date") + pd.Timedelta(days=2)
        start, end = pd.Timestamp(START.replace(year=y)), pd.Timestamp(END.replace(year=y))
        f = f.loc[f.issue_date.between(start, end)].copy()
        if crop == "potato":
            f, _ = build_fixed_polyakov_scores(
                f.assign(feature_cutoff_era_episode_date=f.issue_date - pd.Timedelta(days=2),
                         season=y, field_season=str(y), evaluation_field_day=True,
                         days_to_first_recorded_event=np.nan),
                data, VAAD / "project/src/agro_phenology/late_blight.py",
                years=[y], source_label="site",
            )
            f["polyakov_fixed_july1_score"] = f["polyakov_score_fixed"]
        for k in (1, 2):
            phase = 2 * np.pi * k * f.issue_date.dt.dayofyear / 365.25
            f[f"doy_sin{k}"] = np.sin(phase)
            f[f"doy_cos{k}"] = np.cos(phase)
        reference.append(f)
        actual.update(frozen._features(crop, y, rows))
        scores.update(frozen.daily_scores(crop, y, rows))
    names = weights["features"]
    original = pd.concat(reference, ignore_index=True).set_index("issue_date")[names]
    port = pd.DataFrame.from_dict(actual, orient="index")[names]
    port.index = pd.to_datetime(port.index)
    if not original.index.equals(port.index) or len(port) != ((END - START).days + 1) * len(SEASONS):
        raise AssertionError("A complete five-season site archive is required for this check")
    np.testing.assert_allclose(port, original, atol=1e-10, rtol=0, equal_nan=True)
    expected = model.predict_proba(original)[:, 2]
    predicted = np.array([scores[issue.date()] for issue in original.index])
    np.testing.assert_allclose(predicted, expected, atol=1e-12, rtol=0)
    np.testing.assert_array_equal(predicted >= weights["threshold"], expected >= weights["threshold"])
    print(f"{crop} | site sha256={sha256(raw).hexdigest()}, days={len(port)}, "
          f"max score error={max(abs(predicted-expected)):.3g}, flag mismatches=0")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--write", action="store_true", help="Create the new, previously absent JSON file")
    mode.add_argument("--check", action="store_true", help="Verify export and replay historical scores")
    parser.add_argument("--weather-dir", type=Path, help="Also check complete potato.json and apple.json")
    parser.add_argument("--cell-id", default="mo_01", help="Expected site cell for --weather-dir")
    args = parser.parse_args()
    if args.write and args.weather_dir:
        parser.error("--weather-dir requires --check")
    models = {crop: export(crop) for crop in SPECS}
    payload = (json.dumps({c: row[0] for c, row in models.items()}, indent=2, allow_nan=False) + "\n").encode()
    print(f"{OUTPUT.name} sha256: {sha256(payload).hexdigest()}")
    if args.write:
        with OUTPUT.open("xb") as stream:
            stream.write(payload)
        return
    if OUTPUT.read_bytes() != payload:
        raise ValueError("Stored weights.json differs from the verified export")
    for crop, (weights, model, manifest) in models.items():
        verify_replay(crop, weights, model, manifest)
        if args.weather_dir:
            verify_site(crop, weights, model, args.weather_dir, args.cell_id)


if __name__ == "__main__":
    main()
