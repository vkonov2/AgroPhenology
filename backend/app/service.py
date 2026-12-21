"""Проверка владения, расчёт и запись. Каждый запрос получает одну транзакцию."""

import hashlib
import secrets
from datetime import UTC, datetime
from uuid import UUID, uuid4

import sqlalchemy as sa
from fastapi import Request, Response
from sqlalchemy.dialects.postgresql import insert

from . import catalog, contexts, db, settings
from .grid import valid_grid_cell
from .providers import SourceUnavailable, aggregate, get_provider
from .providers.archive import coverage
from .providers.weather import PRODUCTS, node
from .schemas import EventInput, ForecastInput, InterestInput
from .seed import POSITIVE, VERSION


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        self.status, self.code, self.message = status, code, message


def unknown() -> ApiError:
    return ApiError(404, "NOT_FOUND", "Данные не найдены")


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def visit(conn: sa.Connection, request: Request, response: Response | None = None) -> UUID:
    """Новый визит открывает только обращение к справочнику.

    UPDATE сериализует параллельные намерения одного визита до commit.
    Это также защищает проверку request_id от гонки перед уникальной вставкой.
    """
    now = datetime.now(UTC)
    token = request.cookies.get("visit")
    if token:
        current = conn.scalar(
            db.visits.update()
            .where(
                db.visits.c.token_hash == token_hash(token),
                db.visits.c.expires_at > now,
                db.visits.c.mode == settings.MODE,
            )
            .values(last_seen_at=now, expires_at=now + settings.TTL)
            .returning(db.visits.c.id)
        )
        if current:
            return current
    if response is None:
        raise ApiError(404, "VISIT_EXPIRED", "Визит завершён. Обновите страницу и повторите расчёт")
    token = secrets.token_urlsafe(32)
    visit_id = uuid4()
    conn.execute(
        db.visits.insert().values(
            id=visit_id,
            token_hash=token_hash(token),
            created_at=now,
            mode=settings.MODE,
            last_seen_at=now,
            expires_at=now + settings.TTL,
        )
    )
    response.set_cookie(
        "visit", token, path="/", httponly=True, samesite="lax", secure=request.url.scheme == "https"
    )
    response.headers["X-Visit-Renewed"] = "1"
    return visit_id


def pair(conn: sa.Connection, crop_id: str, cell_id: str) -> tuple[str | None, str, str]:
    """Вернуть болезнь, регион календаря и ячейку источника сигналов."""
    row = conn.execute(
        sa.select(db.forecast_support.c.disease_id)
        .select_from(db.crops.outerjoin(db.forecast_support))
        .where(db.crops.c.crop_id == crop_id)
    ).first()
    if row is None:
        raise unknown()
    disease = row.disease_id
    if settings.MODE == "historical":
        if not valid_grid_cell(cell_id) and cell_id not in ("mo_01", "mo_02", "mo_03"):
            raise unknown()
        if disease and crop_id not in PRODUCTS:
            raise SourceUnavailable()
        return disease, "central_ru", cell_id
    source_cell = cell_id
    if cell_id.startswith("ru_"):
        # Проверяем и ранее использованные ячейки. Наличие FK не даёт допуска.
        if not valid_grid_cell(cell_id):
            raise unknown()
        source_cell = "mo_01"
    region = conn.scalar(sa.select(db.cells.c.region).where(db.cells.c.cell_id == source_cell))
    if not region:
        raise unknown()
    return disease, region, source_cell


def legacy_periods(conn: sa.Connection, crop_id: str, region: str, year: int, supported: bool) -> dict:
    c = db.calendar_events.c
    if settings.MODE == "historical" or not supported:
        # Legacy events remain separate from versioned reference layers.
        return dict(crop_id=crop_id, year=year, region=region, mode=settings.MODE, events=[])
    periods = (
        conn.execute(
            sa.select(c.kind, c.title, c.start, c.end)
            .where(
                c.crop_id == crop_id,
                c.region == region,
                c.year == year,
                c.version == VERSION,
            )
            .order_by(c.start)
        )
        .mappings()
        .all()
    )
    if not periods:
        raise SourceUnavailable()
    return {
        "crop_id": crop_id,
        "year": year,
        "region": region,
        "mode": settings.MODE,
        "events": [dict(p) for p in periods],
    }


def lookup(conn: sa.Connection, visit_id: UUID, forecast_id: UUID) -> dict:
    f = db.forecasts.c
    row = conn.execute(
        sa.select(f.result, f.calendar_id).where(f.visit_id == visit_id, f.id == forecast_id)
    ).first()
    if row is None:
        raise unknown()
    return contexts.enrich(conn, row.result, row.calendar_id)


def calculate(conn: sa.Connection, visit_id: UUID, data: ForecastInput) -> dict:
    f = db.forecasts.c
    previous = conn.execute(
        sa.select(f.result, f.calendar_id).where(
            f.visit_id == visit_id,
            f.request_id == data.request_id,
        )
    ).first()
    inputs = data.model_dump(exclude={"request_id", "calendar_id"})
    if previous:
        if previous.calendar_id != data.calendar_id or any(
            previous.result[k] != v for k, v in inputs.items()
        ):
            raise ApiError(409, "REQUEST_CONFLICT", "Этот запрос уже использован с другими данными")
        return contexts.enrich(conn, previous.result, previous.calendar_id)
    disease, _, source_cell = pair(conn, data.crop_id, data.cell_id)
    if not disease:
        raise ApiError(422, "FORECAST_UNSUPPORTED", "Для этой культуры доступен только календарь")
    if data.calendar_id:
        contexts.check_pair(conn, visit_id, data.calendar_id, data.crop_id, data.cell_id)
    signals = get_provider(settings.MODE).weekly_signals(data.crop_id, source_cell, data.year)
    model_version = signals.model_version
    if data.cell_id.startswith("ru_"):
        # Только для успешного расчёта и в транзакции снимка. /locations
        # остаётся справочником примеров и не раскрывает выбор других людей.
        conn.execute(
            insert(db.cells).values(cell_id=data.cell_id, region="central_ru").on_conflict_do_nothing()
        )
    if source_cell != data.cell_id:
        model_version = f"{model_version}:{source_cell}"
    details = dict(
        **inputs,
        disease_id=disease,
        mode=settings.MODE,
        model_version=model_version,
        data_version=signals.data_version,
    )
    fid = uuid4()
    result = dict(**details, forecast_id=str(fid), adjustment="none", weeks=aggregate(signals))
    if settings.MODE == "historical":
        lat, lng = node(data.crop_id, data.cell_id)
        result["weather_cell"] = dict(lat=lat, lng=lng)
        result["coverage"] = coverage(data.crop_id)
    conn.execute(
        db.forecasts.insert().values(
            **details,
            id=fid,
            request_id=data.request_id,
            calendar_id=data.calendar_id,
            visit_id=visit_id,
            result=result,
        )
    )
    return contexts.enrich(conn, result, data.calendar_id)


def recommendations(conn: sa.Connection, visit_id: UUID, forecast_id: UUID, week_start: str) -> dict:
    result = lookup(conn, visit_id, forecast_id)
    week = next((w for w in result["weeks"] if w["start"] == week_start), None)
    if week is None or week["level"] not in POSITIVE:
        raise ApiError(422, "INVALID_WEEK", "Выберите доступную неделю с сигналом")
    if result["mode"] == "historical":
        material = catalog.advice(conn, result, week_start)
        events = []
        if material["reason"] == "available":
            events.append(
                dict(kind="prevention", title="Осмотр растений", start=week_start, end=week_start)
            )
        return dict(forecast_id=str(forecast_id), week_start=week_start, events=events, **material)
    a = db.advice.c
    row = (
        conn.execute(
            sa.select(a.actions, a.active_substances, a.sources, a.status).where(
                a.disease_id == result["disease_id"],
                a.level == week["level"],
                a.version == result["data_version"],
                a.status == ("demo" if result["mode"] == "demo" else "reviewed"),
            )
        )
        .mappings()
        .first()
    )
    if not row:
        raise SourceUnavailable()
    event = {"kind": "prevention", "title": "Осмотр растений", "start": week_start, "end": week_start}
    return dict(
        forecast_id=str(forecast_id),
        week_start=week_start,
        events=[event],
        reason="available",
        checks=[],
        products=[],
        note="",
        **row,
    )


def disease(conn: sa.Connection, disease_id: str) -> dict:
    c = db.diseases.c
    row = (
        conn.execute(
            sa.select(
                c.disease_id,
                c.title,
                c.summary,
                c.symptoms,
                c.media,
                c.sources,
                c.status,
            ).where(c.disease_id == disease_id)
        )
        .mappings()
        .first()
    )
    if not row:
        raise unknown()
    if row["status"] == "pending" or (settings.MODE != "demo" and row["status"] != "reviewed"):
        raise SourceUnavailable()
    return dict(row)


def save_interest(conn: sa.Connection, visit_id: UUID, data: InterestInput) -> dict:
    lookup(conn, visit_id, data.forecast_id)
    fields = data.model_dump()
    conn.execute(
        insert(db.interests)
        .values(visit_id=visit_id, **fields)
        .on_conflict_do_update(
            index_elements=["visit_id"],
            set_=dict(**fields, updated_at=sa.func.now()),
        )
    )
    return {"saved": True, "choice": data.choice}


def log_event(conn: sa.Connection, visit_id: UUID, data: EventInput) -> None:
    if data.forecast_id:
        result = lookup(conn, visit_id, data.forecast_id)
        if data.crop_id and data.crop_id != result["crop_id"]:
            raise ApiError(422, "INVALID_CROP", "Культура не совпадает с расчётом")
    elif data.crop_id and not conn.scalar(
        sa.select(db.crops.c.crop_id).where(db.crops.c.crop_id == data.crop_id)
    ):
        raise unknown()
    conn.execute(
        insert(db.events)
        .values(
            visit_id=visit_id,
            **data.model_dump(),
        )
        .on_conflict_do_nothing()
    )
