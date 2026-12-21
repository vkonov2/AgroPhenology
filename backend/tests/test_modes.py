"""Проверка настроек до импорта сервера, без БД и сети."""

import runpy

import pytest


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
            runpy.run_module("app.settings")
    else:
        assert runpy.run_module("app.settings")["PUBLIC_CONFIG"]["mode"] == expected
