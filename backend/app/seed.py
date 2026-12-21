"""Проверить комплект и добавить отсутствующие записи в одной транзакции."""

from pathlib import Path

from pydantic import TypeAdapter
from sqlalchemy import Connection, func, select
from sqlalchemy.dialects.postgresql import insert

from . import catalog, db
from .content import DISEASES, MEDIA_DIR
from .providers import get_provider
from .schemas import Calendar, Crop, Disease, Location
from .settings import KIT, MODE

VERSION = "demo-v1"
POSITIVE = ("rare", "recurring", "frequent")
DEMO_ACTIONS = [
    "Запланируйте осмотр растений.",
    "Если заметите изменения, сфотографируйте их и уточните причину у специалиста.",
]


def normalize(value: str) -> str:
    return " ".join(value.casefold().replace("ё", "е").split())


def read(filename, schema):
    raw = (KIT / "fixtures" / f"{filename}.json").read_bytes()
    return TypeAdapter(list[schema]).validate_json(raw, strict=True)


def catalogue():
    crops = read("crops", Crop)
    locations = read("locations", Location)
    calendars = read("calendars", Calendar)
    diseases = TypeAdapter(list[Disease]).validate_python(DISEASES)
    ids = {c.crop_id for c in crops}
    if not (
        len(ids) == len(crops) == len(calendars) == len(diseases) == 6
        and len({d.disease_id for d in diseases}) == 6
        and {c.crop_id for c in calendars} == ids
        and {(c.disease_id, c.disease_title) for c in crops}
        == {(d.disease_id, d.title) for d in diseases}
        and len({loc.cell_id for loc in locations}) == len(locations) == 3
    ):
        raise ValueError("Не совпадают идентификаторы комплекта демонстрации")
    for cal in calendars:
        if sorted(event.kind for event in cal.events) != ["harvest", "planting"]:
            raise ValueError("Нет календаря посадки или сбора")
    for d in diseases:
        if any(not (MEDIA_DIR / Path(m.src).name).is_file() for m in d.media):
            raise ValueError(f"Для {d.disease_id} нет иллюстрации")
    return crops, locations, calendars, diseases


def seed(conn: Connection) -> None:
    crops, locations, calendars, diseases = catalogue()
    get_provider(MODE)

    # Существующие карточки, снимки и пользовательские данные не перезаписываем.
    def add(table, rows):
        conn.execute(insert(table).on_conflict_do_nothing(), rows)

    add(db.diseases, [dict(d.model_dump(), version=VERSION) for d in diseases])
    add(
        db.crops,
        [dict(c.model_dump(exclude={"disease_title"}), position=i) for i, c in enumerate(crops)],
    )
    add(db.forecast_support, [dict(crop_id=c.crop_id, disease_id=c.disease_id) for c in crops])
    add(db.cells, [{"cell_id": loc.cell_id, "region": "mo"} for loc in locations])
    add(db.locations, [dict(loc.model_dump(), normalized=normalize(loc.title)) for loc in locations])
    add(
        db.calendar_events,
        [
            dict(event.model_dump(), crop_id=c.crop_id, region=c.region, year=c.year, version=VERSION)
            for c in calendars
            for event in c.events
        ],
    )
    add(
        db.advice,
        [
            {
                "disease_id": d.disease_id,
                "level": level,
                "version": VERSION,
                "status": "demo",
                "actions": DEMO_ACTIONS,
                "active_substances": [],
                "sources": [],
            }
            for d in diseases
            for level in POSITIVE
        ],
    )

    catalog.seed_catalog(conn)


def ready(conn: Connection) -> bool:
    expected = [
        (db.crops, 14),
        (db.forecast_support, 6),
        (db.diseases, 6),
        (db.cells, 3),
        (db.locations, 3),
        (db.calendar_events, 12),
        (db.advice, 18),
    ]
    checks = [select(func.count()).select_from(t).scalar_subquery() >= n for t, n in expected]
    return all(conn.execute(select(*checks)).one())


if __name__ == "__main__":
    with db.engine.begin() as connection:
        seed(connection)
        if not ready(connection):
            raise RuntimeError("Справочники не готовы")
    print("Справочники проверены и загружены")
