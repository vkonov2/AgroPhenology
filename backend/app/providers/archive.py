"""Read-through archive for the seasonal calendar. No field, visit or request IDs stored."""

import gzip
import hashlib
import json
import os
import sqlite3
import threading
import time
import zlib
from contextlib import closing
from dataclasses import dataclass
from datetime import date, timedelta
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError

from . import Day, END, SEASONS, START, SourceUnavailable
from . import frozen, weather, weather_rules

# The service runs one process. Concurrent users of the same node share one cold fetch.
# Keep the original SQLite quota keys. All ERA5 crops share "potato".
_LOCKS = {k: threading.Lock() for k in ("potato", "apple")}
_LIMITS = {
    "potato": ((60, 3), (3600, 30), (86400, 70)),
    "apple": ((1, 1), (60, 15), (3600, 90), (86400, 440)),
}
_DAYS = tuple(START + timedelta(days=i) for i in range((END - START).days + 1))
# First and last labelled days actually seen by each frozen fit, verified by export_frozen.
# Do not extrapolate high first-registration scores into the unobserved autumn.
TRAIN_DATES = {"potato": ("05-25", "09-19"), "apple": ("04-02", "09-18")}


def coverage(crop: str) -> dict[str, str]:
    if crop in weather_rules.VERSIONS:
        return {"start": str(START), "end": str(END)}
    left, right = TRAIN_DATES[crop]
    return {"start": max(str(START), f"{START.year}-{left}"), "end": min(str(END), f"{END.year}-{right}")}


_SCHEMA = """
CREATE TABLE IF NOT EXISTS inputs (
    url TEXT PRIMARY KEY, received_at INTEGER NOT NULL, digest TEXT NOT NULL, raw BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS outputs (
    url TEXT NOT NULL, version TEXT NOT NULL, data_version TEXT NOT NULL,
    flags TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(url,version,data_version)
);
CREATE TABLE IF NOT EXISTS attempts (crop TEXT NOT NULL, started REAL NOT NULL, retry_after REAL);
"""


@dataclass(frozen=True)
class Run:
    model_version: str
    data_version: str
    days: dict[int, dict[date, Day]]
    timezone = "Europe/Moscow"

    def daily_flags(self, season: int):
        return self.days[season]


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _reserve(db: sqlite3.Connection, crop: str):
    now = time.time()
    with db:
        db.execute("DELETE FROM attempts WHERE started <= ? AND coalesce(retry_after,0)<=?", (now-86400, now))
        rows = db.execute("SELECT started,retry_after FROM attempts WHERE crop=?", (crop,)).fetchall()
        if any(retry and retry > now for _, retry in rows) or any(
            sum(start > now - duration for start, _ in rows) >= limit
            for duration, limit in _LIMITS[crop]
        ):
            raise SourceUnavailable("Лимит новых архивов")
        return db.execute("INSERT INTO attempts(crop,started) VALUES (?,?)", (crop, now)).lastrowid


def _fetch(db, crop, url):
    request_id = _reserve(db, crop)
    try:
        return weather.download(url)
    except HTTPError as exc:
        if exc.code in (429, 503):
            value = exc.headers.get("Retry-After", "")
            delay = max(60, int(value)) if value.isdecimal() else 3600
            with db:
                db.execute("UPDATE attempts SET retry_after=? WHERE rowid=?", (time.time()+delay, request_id))
        raise SourceUnavailable("Поставщик недоступен") from exc


def _flags(crop: str, rows: weather.Rows | weather_rules.HourlyRows) -> str:
    days = {}
    support = coverage(crop)
    model = weather_rules if crop in weather_rules.VERSIONS else frozen
    for year in SEASONS:
        forecast = model.daily_flags(crop, year, rows)
        for d in _DAYS:
            key = d.replace(year=year)
            f = forecast.get(key) if support["start"] <= str(d) <= support["end"] else None
            days[str(key)] = int(f.signal) if f and f.valid else None
    if all(flag is None for flag in days.values()):
        raise SourceUnavailable("Нет пригодных дат выпуска")
    return json.dumps(days, separators=(",", ":"))


def _restore(version: str, data_version: str, flags: str) -> Run:
    mapping = json.loads(flags)
    days = {year: {} for year in SEASONS}
    for year in SEASONS:
        for d in _DAYS:
            day = d.replace(year=year)
            value = mapping[str(day)]
            if value is not None and (type(value) is not int or value not in (0, 1)):
                raise SourceUnavailable("Повреждены сигналы")
            days[year][day] = Day(value == 1, value is not None)
    return Run(version, data_version, days)


class WeatherAdapter:
    def __init__(self, crop: str, directory: Path, allow_fetch: bool):
        self.crop = crop
        self.source = "potato" if crop in weather.ERA_CROPS else "apple"
        self.version = weather_rules.VERSIONS.get(crop) or frozen.model_version(crop) + ":support-v1"
        self.path = directory / "weather.sqlite3"
        self.allow_fetch = allow_fetch

    def open(self, cell_id: str) -> Run:
        point = weather.node(self.crop, cell_id)
        url = weather.archive_url(self.crop, point)
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with closing(sqlite3.connect(self.path, timeout=4)) as db:
                db.executescript(_SCHEMA)
                cached = self._cached(db, url)
                if cached:
                    return cached
                lock = _LOCKS[self.source]
                if not lock.acquire(timeout=4):
                    raise SourceUnavailable("Источник занят")
                try:
                    return self._cached(db, url) or self._compute(db, url, point)
                finally:
                    lock.release()
        except (sqlite3.Error, OSError, HTTPException, zlib.error, EOFError, ValueError, TypeError, KeyError) as exc:
            raise SourceUnavailable("Архив недоступен") from exc

    def _data_version(self, digest):
        return weather.PRODUCTS[self.crop] + ":" + digest

    def _cached(self, db, url):
        row = db.execute("SELECT digest FROM inputs WHERE url=?", (url,)).fetchone()
        if row is None:
            return None
        data_version = self._data_version(row[0])
        stored = db.execute(
            "SELECT flags,digest FROM outputs WHERE url=? AND version=? AND data_version=?",
            (url, self.version, data_version),
        ).fetchone()
        if not stored:
            return None
        if not isinstance(stored[0], str) or _digest(stored[0].encode()) != stored[1]:
            raise SourceUnavailable("Контрольная сумма сигналов не совпала")
        return _restore(self.version, data_version, stored[0])

    def _compute(self, db, url, point):
        saved = db.execute("SELECT digest,raw FROM inputs WHERE url=?", (url,)).fetchone()
        if saved:
            raw = gzip.decompress(saved[1])
            if _digest(raw) != saved[0]:
                raise SourceUnavailable("Контрольная сумма архива не совпала")
        elif self.allow_fetch:
            raw = _fetch(db, self.source, url)
        else:
            raise SourceUnavailable("Узел ещё не загружен")
        received = int(time.time())
        rows = weather.parse(self.crop, point, raw)
        flags = _flags(self.crop, rows)
        digest = _digest(raw)
        data_version = self._data_version(digest)
        with db:
            if not saved:
                db.execute("INSERT INTO inputs VALUES(?,?,?,?)", (url, received, digest, gzip.compress(raw, 4)))
            db.execute("INSERT INTO outputs VALUES(?,?,?,?,?)",
                       (url, self.version, data_version, flags, _digest(flags.encode())))
        return _restore(self.version, data_version, flags)


def configured_adapters():
    path = os.getenv("WEATHER_ARCHIVE")
    if not path:
        return {}
    fetch = os.getenv("WEATHER_FETCH", "false").lower() == "true"
    return {crop: WeatherAdapter(crop, Path(path), fetch) for crop in weather.PRODUCTS}
