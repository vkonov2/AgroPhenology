"""Серверный контекст открытия. Открытие в API ещё не означает показ на экране."""

from uuid import UUID, uuid4

import sqlalchemy as sa

from . import catalog, db, substance_guide
from .providers import SourceUnavailable


def crop_list(conn):
    meta = catalog.crop_meta(conn)
    crops, support, diseases = db.crops, db.forecast_support, db.diseases
    rows = conn.execute(
        sa.select(crops.c.crop_id, support.c.disease_id, diseases.c.title.label("disease_title"))
        .select_from(
            crops.outerjoin(support).outerjoin(diseases, support.c.disease_id == diseases.c.disease_id)
        )
        .order_by(crops.c.position, crops.c.crop_id)
    ).mappings()
    return [
        dict(
            **row,
            **meta[row.crop_id],
            calendar_available=True,
            forecast_available=bool(row.disease_id),
            forecast_issue_ids=[row.disease_id] if row.disease_id else [],
        )
        for row in rows
        if row.crop_id in meta
    ]


def owned(conn, visit_id, calendar_id):
    from .service import unknown

    c = db.calendars.c
    row = (
        conn.execute(sa.select(db.calendars).where(c.visit_id == visit_id, c.id == calendar_id))
        .mappings()
        .first()
    )
    if not row:
        raise unknown()
    return row


def open_calendar(
    conn,
    visit_id: UUID,
    crop_id: str,
    cell_id: str,
    year: int,
    flow_id: UUID | None,
    calendar_id: UUID | None,
):
    from .service import ApiError, pair, legacy_periods

    disease_id, region, _ = pair(conn, crop_id, cell_id)
    c = db.calendars.c
    if calendar_id:
        previous = owned(conn, visit_id, calendar_id)
    elif flow_id:
        previous = (
            conn.execute(sa.select(db.calendars).where(c.visit_id == visit_id, c.flow_id == flow_id))
            .mappings()
            .first()
        )
    else:
        previous = None
    content = catalog.calendar(conn, crop_id)
    if not content:
        raise SourceUnavailable()
    if previous:
        if (
            (previous.crop_id, previous.cell_id) != (crop_id, cell_id)
            or (flow_id and previous.flow_id != flow_id)
            or previous.content_version != content["content_version"]
        ):
            raise ApiError(409, "CALENDAR_CONFLICT", "Откройте календарь заново")
        flow_id, calendar_id = previous.flow_id, previous.id
    else:
        calendar_id, flow_id = uuid4(), flow_id or uuid4()
        conn.execute(
            db.calendars.insert().values(
                id=calendar_id,
                flow_id=flow_id,
                visit_id=visit_id,
                crop_id=crop_id,
                cell_id=cell_id,
                content_version=content["content_version"],
                forecast_available=bool(disease_id),
            )
        )
    periods = legacy_periods(conn, crop_id, region, year, bool(disease_id))
    if periods["mode"] == "historical":
        guide = substance_guide.for_crop(conn, content["content_version"], crop_id, content["issues"])
        if guide:
            content["substance_guide"] = guide
    return dict(
        **periods,
        **content,
        calendar_id=calendar_id,
        flow_id=flow_id,
    )


def issue(conn, visit_id, calendar_id, issue_id, advice):
    from .service import ApiError, unknown

    ctx = owned(conn, visit_id, calendar_id)
    if catalog.calendar(conn, ctx.crop_id)["content_version"] != ctx.content_version:
        raise ApiError(409, "CALENDAR_CONFLICT", "Откройте календарь заново")
    detail = catalog.issue(conn, ctx.crop_id, issue_id, include_advice=advice)
    if not detail:
        raise unknown()
    return detail


def check_pair(conn, visit_id, calendar_id, crop_id, cell_id):
    from .service import ApiError

    ctx = owned(conn, visit_id, calendar_id)
    if ctx.crop_id != crop_id or ctx.cell_id != cell_id or not ctx.forecast_available:
        raise ApiError(422, "INVALID_CALENDAR", "Проверьте культуру и район календаря")


def enrich(conn, result, calendar_id):
    """Доступность зависит от действующих редакций и проверяется при каждом чтении."""
    if result["mode"] == "historical":
        available = catalog.availability(conn, result)
    else:
        levels = set(
            conn.scalars(
                sa.select(db.advice.c.level).where(
                    db.advice.c.status == "demo",
                    db.advice.c.disease_id == result["disease_id"],
                    db.advice.c.version == result["data_version"],
                )
            )
        )
        card = (
            conn.scalar(
                sa.select(db.diseases.c.status).where(db.diseases.c.disease_id == result["disease_id"])
            )
            == "demo"
        )
        available = [
            dict(
                issue_id=result["disease_id"],
                week_start=w["start"],
                can_open_issue=card,
                can_open_advice=w["level"] in levels,
                reason=(
                    "available"
                    if w["level"] in levels
                    else {"none": "no_signal", "insufficient": "insufficient_data"}.get(
                        w["level"], "unavailable"
                    )
                ),
            )
            for w in result["weeks"]
        ]
    data = dict(result, availability=available)
    if calendar_id:
        data["calendar_id"] = str(calendar_id)
    return data
