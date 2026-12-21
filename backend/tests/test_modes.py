"""Проверка настроек и версии поставки без БД и сети."""

import json
import runpy
from pathlib import Path

import pytest

from app.attribution import first_touch

ROOT = Path(__file__).resolve().parents[2]
SETTINGS = ROOT / "backend/app/settings.py"


def test_visit_version_matches_web_and_api():
    client = json.loads((ROOT / "frontend/package.json").read_text())
    contract = json.loads((ROOT / "docs/dacha-mvp/openapi.json").read_text())
    assert first_touch({})["app_version"] == client["version"] == contract["info"]["version"]


@pytest.mark.parametrize(
    ("mode", "traffic", "expected"),
    [
        (None, None, "historical"),
        (None, "external", "historical"),
        ("historical", "internal", "historical"),
        ("demo", "test", "demo"),
        ("demo", "internal", "demo"),
        ("demo", "external", None),
        ("demo", " External ", None),
        ("", None, None),
    ],
)
def test_mode_is_explicit(monkeypatch, mode, traffic, expected):
    for key, value in (("RISK_MODE", mode), ("DACHA_TRAFFIC_TYPE", traffic)):
        if value is None:
            monkeypatch.delenv(key, raising=False)
        else:
            monkeypatch.setenv(key, value)
    if expected is None:
        with pytest.raises(ValueError, match="RISK_MODE"):
            runpy.run_path(str(SETTINGS))
    else:
        assert runpy.run_path(str(SETTINGS))["PUBLIC_CONFIG"]["mode"] == expected
