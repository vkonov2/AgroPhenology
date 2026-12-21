"""Приём событий клиента. Проверки связей не зависят от порядка доставки."""

import hashlib
import json

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import insert

from . import catalog, contexts, db, service
from .telemetry import UserEvent

COLUMNS = set(db.events.c.keys())
IMPRESSIONS = {
    "landing_view",
    "calendar_view",
    "forecast_available_view",
    "forecast_unavailable_view",
    "forecast_view",
    "advice_available_view",
    "product_list_view",
    "product_item_view",
    "interest_view",
}


def digest(payload):
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def invalid():
    return service.ApiError(422, "INVALID_EVENT", "Проверьте параметры события")


def check_material(conn, data, result):
    item = catalog.issue(conn, data.crop_id, data.issue_id, include_advice=False)
    if not item or (result and data.issue_id != result["disease_id"]):
        raise invalid()
    if data.name in {"disease_open", "issue_open"}:
        if (item["type"] == "disease") != (data.name == "disease_open"):
            raise invalid()
        return
    if result:
        if result["mode"] == "demo":
            if (
                data.advice_id not in (None, "demo")
                or data.name.startswith("product")
                or data.product_id
            ):
                raise invalid()
            if not any(
                w["can_open_advice"] and w["week_start"] == data.week_start
                for w in result["availability"]
            ):
                raise invalid()
            return
        detail = catalog.advice(conn, result, data.week_start)
    else:
        detail = catalog.issue(conn, data.crop_id, data.issue_id, include_advice=True)["advice"]
    if detail["reason"] != "available" or (data.advice_id and detail["advice_id"] != data.advice_id):
        raise invalid()
    if data.name == "product_list_view" and not detail["products"]:
        raise invalid()
    if data.product_id and data.product_id not in {p["product_id"] for p in detail["products"]}:
        raise invalid()


def validate(conn, visit_id, data):
    if data.calendar_id:
        ctx = contexts.owned(conn, visit_id, data.calendar_id)
        if ctx.flow_id != data.flow_id or (data.crop_id and ctx.crop_id != data.crop_id):
            raise invalid()
        if data.forecast_available is not None and ctx.forecast_available != data.forecast_available:
            raise invalid()
        if (
            data.name in {"forecast_unavailable_view", "forecast_request_interest"}
            or data.answer_context == "calendar_only"
        ):
            if ctx.forecast_available:
                raise invalid()
        elif (
            data.name in {"forecast_click", "forecast_available_view", "forecast_view"}
            and not ctx.forecast_available
        ):
            raise invalid()
    elif data.crop_id and not conn.scalar(
        sa.select(db.crops.c.crop_id).where(db.crops.c.crop_id == data.crop_id)
    ):
        raise invalid()

    result = None
    if data.forecast_id:
        result = service.lookup(conn, visit_id, data.forecast_id)
        if data.crop_id and data.crop_id != result["crop_id"]:
            raise service.ApiError(422, "INVALID_CROP", "Культура не совпадает с расчётом")
        if isinstance(data, UserEvent):
            if not data.calendar_id or result.get("calendar_id") != str(data.calendar_id):
                raise invalid()
            if data.week_start and not any(w["start"] == data.week_start for w in result["weeks"]):
                raise invalid()
    if data.request_id:
        f = db.forecasts.c
        request = conn.execute(
            sa.select(f.calendar_id, f.id).where(f.visit_id == visit_id, f.request_id == data.request_id)
        ).first()
        if request and request.calendar_id != data.calendar_id:
            raise invalid()
        if data.forecast_id and (not request or request.id != data.forecast_id):
            raise invalid()
    if data.issue_id:
        check_material(conn, data, result)


def record(conn, visit_id, data):
    values = data.model_dump(exclude_none=True)
    checksum = digest(data.model_dump(exclude_none=True, mode="json"))
    v2 = isinstance(data, UserEvent)
    e = db.events.c

    def existing():
        previous = conn.execute(
            sa.select(e.visit_id, e.payload_hash, e.name, e.crop_id, e.forecast_id).where(
                e.event_id == data.event_id
            )
        ).first()
        if not previous:
            return False
        same = (
            previous.payload_hash == checksum
            if previous.payload_hash
            else not v2
            and (previous.name, previous.crop_id, previous.forecast_id)
            == (data.name, data.crop_id, data.forecast_id)
        )
        if previous.visit_id != visit_id or not same:
            raise service.ApiError(409, "EVENT_CONFLICT", "Ключ события уже занят")
        return True

    if existing():
        return
    if v2:
        validate(conn, visit_id, data)
    elif data.forecast_id:
        snapshot = service.lookup(conn, visit_id, data.forecast_id)
        if data.crop_id and data.crop_id != snapshot["crop_id"]:
            raise service.ApiError(422, "INVALID_CROP", "Культура не совпадает с расчётом")
    elif data.crop_id and not conn.scalar(
        sa.select(db.crops.c.crop_id).where(db.crops.c.crop_id == data.crop_id)
    ):
        raise service.unknown()
    props = {k: values.pop(k) for k in set(values) - COLUMNS}
    dedup = None
    if v2 and data.name in IMPRESSIONS:
        dedup = digest(
            [data.name]
            if data.name == "landing_view"
            else [data.name, str(data.calendar_id), str(data.forecast_id), props]
        )
    added = conn.scalar(
        insert(db.events)
        .values(visit_id=visit_id, payload_hash=checksum, dedup_key=dedup, props=props, **values)
        .on_conflict_do_nothing()
        .returning(e.event_id)
    )
    if not added:
        existing()
