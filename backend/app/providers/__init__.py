"""Weekly summaries use civil dates in Europe/Moscow, never ISO week numbers."""

import json
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path
from typing import Protocol

FIXTURES = Path(__file__).resolve().parents[3] / "docs" / "dacha-mvp" / "fixtures"
SEASONS = (2022, 2023, 2024, 2025, 2026)
START = date(2027, 4, 5)
END = date(2027, 10, 31)
MONDAYS = tuple(START + timedelta(days=n) for n in range(0, (END - START).days, 7))
SUNDAY = timedelta(days=6)
Vote = bool | None


class SourceUnavailable(Exception):
    """No compatible input for this request. The API must return 503."""


@dataclass(frozen=True)
class WeeklySignals:
    weeks: Mapping[date, Mapping[int, Vote]]
    model_version: str
    data_version: str


class RiskProvider(Protocol):
    def weekly_signals(self, crop_id: str, cell_id: str, year: int) -> WeeklySignals: ...


def level(hits: int, valid: int) -> str:
    if not 0 <= hits <= valid <= len(SEASONS):
        raise ValueError("Invalid season counts")
    if valid < 3:
        return "insufficient"
    if not hits:
        return "none"
    if 5 * hits >= 4 * valid:
        return "frequent"
    if 5 * hits >= 2 * valid:
        return "recurring"
    return "rare"


def aggregate(signals: WeeklySignals) -> list[dict]:
    result = []
    for monday in MONDAYS:
        votes = signals.weeks.get(monday, {})
        hits = [y for y in SEASONS if votes.get(y) is True]
        missing = [y for y in SEASONS if votes.get(y) is None]
        valid = len(SEASONS) - len(missing)
        result.append({
            "start": monday.isoformat(),
            "end": (monday + SUNDAY).isoformat(),
            "hits": len(hits),
            "valid": valid,
            "level": level(len(hits), valid),
            "hit_years": hits,
            "missing_years": missing,
        })
    return result


class FixtureProvider:
    """Validate at startup. Expand only the requested pair at forecast time."""

    def __init__(self, directory: Path = FIXTURES):
        self._rows: dict[tuple[str, str], dict[date, str]] = {}
        try:
            self._load(directory)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            raise SourceUnavailable("Invalid demo data") from exc

    def _load(self, directory: Path) -> None:
        data = json.loads((directory / "signals.json").read_text(encoding="utf-8"))
        if not isinstance(data, dict) or set(data) != {
            "years", "coverage_start", "coverage_end", "default_mask", "rows"
        }:
            raise ValueError("Unexpected signals schema")
        if (data["years"] != list(SEASONS) or data["coverage_start"] != str(START)
                or data["coverage_end"] != str(END) or data["default_mask"] != "00000"
                or not isinstance(data["rows"], list)):
            raise ValueError("Unexpected coverage")
        self._default = data["default_mask"]
        crops = json.loads((directory / "crops.json").read_text(encoding="utf-8"))
        cells = json.loads((directory / "locations.json").read_text(encoding="utf-8"))
        crop_ids = {crop["crop_id"] for crop in crops}
        cell_ids = {cell["cell_id"] for cell in cells}
        for row in data["rows"]:
            if not isinstance(row, dict) or set(row) != {
                "crop_id", "cell_id", "first_monday", "masks"
            }:
                raise ValueError("Invalid signal row")
            pair = row["crop_id"], row["cell_id"]
            if pair in self._rows or pair[0] not in crop_ids or pair[1] not in cell_ids:
                raise ValueError("Duplicate or unknown pair")
            first = date.fromisoformat(row["first_monday"])
            masks = row["masks"]
            if not isinstance(masks, list) or len(masks) != 5:
                raise ValueError("Expected five masks")
            self._rows[pair] = {}
            for offset, mask in enumerate(masks):
                monday = first + timedelta(weeks=offset)
                if (monday not in MONDAYS or not isinstance(mask, str)
                        or len(mask) != len(SEASONS) or not set(mask) <= set("01?")):
                    raise ValueError("Invalid mask or date")
                self._rows[pair][monday] = mask

    def weekly_signals(self, crop_id: str, cell_id: str, year: int) -> WeeklySignals:
        row = self._rows.get((crop_id, cell_id))
        if year != START.year or row is None:
            raise SourceUnavailable("No signal row")
        values = {"0": False, "1": True, "?": None}
        weeks = {}
        for monday in MONDAYS:
            mask = row.get(monday, self._default)
            weeks[monday] = {y: values[c] for y, c in zip(SEASONS, mask, strict=True)}
        return WeeklySignals(weeks, model_version="fixture-v1", data_version="demo-v1")


@dataclass(frozen=True)
class Day:
    signal: bool
    valid: bool


class LocalArchive(Protocol):
    """One cell, one model and signal definition, one versioned local dataset."""

    timezone: str
    model_version: str
    data_version: str

    def daily_flags(self, season: int) -> Mapping[date, Day]:
        """Return only quality-tagged civil dates, {} for an absent season."""
        ...


class HistoricalAdapter(Protocol):
    def open(self, cell_id: str) -> LocalArchive:
        """Validate model inputs and metadata, or raise SourceUnavailable."""
        ...


def season_vote(monday: date, season: int, days: Mapping[date, Day]) -> Vote:
    # Match each month/day independently: leap years do not shift March onwards.
    all_negative = True
    for offset in range(7):
        source_date = (monday + timedelta(days=offset)).replace(year=season)
        day = days.get(source_date)
        if day is None or day.valid is not True or type(day.signal) is not bool:
            all_negative = False
        elif day.signal:
            return True
    return False if all_negative else None


class HistoricalProvider:
    """Read the five seasons independently. Never substitute synthetic data."""

    def __init__(self, adapters: Mapping[str, HistoricalAdapter] | None = None):
        self._adapters = dict(adapters or {})

    def weekly_signals(self, crop_id: str, cell_id: str, year: int) -> WeeklySignals:
        adapter = self._adapters.get(crop_id)
        if year != START.year or adapter is None:
            raise SourceUnavailable("No compatible adapter")
        weeks: dict[date, dict[int, Vote]] = {m: {} for m in MONDAYS}
        try:
            archive = adapter.open(cell_id)
            if (archive.timezone != "Europe/Moscow"
                    or not archive.model_version or not archive.data_version):
                raise SourceUnavailable("Incompatible historical archive")
            for season in SEASONS:
                days = archive.daily_flags(season)
                for monday, votes in weeks.items():
                    votes[season] = season_vote(monday, season, days)
        except OSError as exc:
            raise SourceUnavailable("Archive unavailable") from exc
        return WeeklySignals(weeks, archive.model_version, archive.data_version)


@lru_cache(maxsize=2)
def get_provider(mode: str) -> RiskProvider:
    if mode == "demo":
        return FixtureProvider()
    if mode == "historical":
        from .archive import configured_adapters
        return HistoricalProvider(configured_adapters())
    raise SourceUnavailable("Unsupported provider")
