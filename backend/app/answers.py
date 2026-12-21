"""Последний выбор визита, неизменяемые версии и доставка подтверждений."""

from datetime import UTC, datetime
from uuid import uuid4

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import insert

from . import contexts, db, service
from .telemetry import Answer


def conflict():
    return service.ApiError(409, "ANSWER_CONFLICT", "Ответ уже изменился. Обновите страницу")


def save(conn, visit_id, data):
    # visit() holds the visit row lock for this transaction.
    i, a = db.interests.c, db.answer_history.c
    v2 = isinstance(data, Answer)
    current = conn.scalar(sa.select(i.version).where(i.visit_id == visit_id)) or 0
    fields = dict(forecast_id=data.forecast_id, choice=data.choice)
    if v2:
        ctx = contexts.owned(conn, visit_id, data.calendar_id)
        fields.update(
            calendar_id=data.calendar_id,
            answer_context=data.answer_context,
            answer_request_id=data.answer_request_id,
        )
        previous = (
            conn.execute(
                sa.select(db.answer_history).where(
                    a.visit_id == visit_id, a.answer_request_id == data.answer_request_id
                )
            )
            .mappings()
            .first()
        )
        if previous:
            if previous.version != data.expected_version + 1 or any(
                previous[k] != v for k, v in fields.items()
            ):
                raise conflict()
            return dict(saved=True, choice=previous.choice, version=previous.version)
        if ctx.forecast_available != bool(data.forecast_id):
            raise service.ApiError(422, "INVALID_CONTEXT", "Проверьте источник ответа")
        if data.forecast_id:
            result = service.lookup(conn, visit_id, data.forecast_id)
            if result.get("calendar_id") != str(data.calendar_id):
                raise service.ApiError(422, "INVALID_CONTEXT", "Ответ относится к другому календарю")
        if current != data.expected_version:
            raise conflict()
    else:
        result = service.lookup(conn, visit_id, data.forecast_id)
        fields.update(
            calendar_id=result.get("calendar_id"), answer_context="legacy", answer_request_id=uuid4()
        )
    fields["version"] = current + 1
    now = datetime.now(UTC)
    conn.execute(
        insert(db.interests)
        .values(visit_id=visit_id, **fields, created_at=now, updated_at=now)
        .on_conflict_do_update(index_elements=["visit_id"], set_=dict(**fields, updated_at=now))
    )
    conn.execute(db.answer_history.insert().values(visit_id=visit_id, **fields, created_at=now))
    receipt = dict(saved=True, choice=data.choice)
    if v2:
        receipt["version"] = fields["version"]
    return receipt


def deliver(limit=50):
    """Фиксация события и снятие с очереди атомарны даже при нескольких процессах."""
    a, c = db.answer_history.c, db.calendars.c
    with db.engine.begin() as conn:
        rows = (
            conn.execute(
                sa.select(db.answer_history, c.crop_id, c.flow_id)
                .join_from(db.answer_history, db.calendars, a.calendar_id == c.id)
                .where(a.delivered_at.is_(None), a.answer_context != "legacy")
                .order_by(a.created_at)
                .limit(limit)
                .with_for_update(of=db.answer_history, skip_locked=True)
            )
            .mappings()
            .all()
        )
        for row in rows:
            conn.execute(
                db.events.insert().values(
                    event_id=uuid4(),
                    visit_id=row.visit_id,
                    name="interest_saved",
                    analytics_version=2,
                    occurred_at=row.created_at,
                    calendar_id=row.calendar_id,
                    crop_id=row.crop_id,
                    flow_id=row.flow_id,
                    forecast_id=row.forecast_id,
                    answer_request_id=row.answer_request_id,
                    props={"choice": row.choice, "answer_context": row.answer_context},
                )
            )
            conn.execute(
                db.answer_history.update()
                .where(a.visit_id == row.visit_id, a.version == row.version)
                .values(delivered_at=sa.func.clock_timestamp())
            )
        return len(rows)


def flush():
    try:
        deliver()
    except sa.exc.SQLAlchemyError:
        # Ответ уже сохранён. Повтор при следующей записи, старте или через CLI.
        return


if __name__ == "__main__":
    total = 0
    while n := deliver():
        total += n
    print(f"Доставлено подтверждений: {total}")
