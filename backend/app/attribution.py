"""Атрибуция только при создании визита. Источник трафика задаёт сервер."""

import hashlib
import os
import re
from uuid import UUID


def visit_key(visit_id: UUID) -> str:
    # Не cookie и не идентификатор для авторизации. Смена визита инвалидирует очередь.
    return hashlib.sha256(b"dacha/journal/" + visit_id.bytes).hexdigest()


def first_touch(headers):
    traffic = os.getenv("DACHA_TRAFFIC_TYPE", "unknown")
    if traffic not in {"test", "internal", "external"}:
        traffic = "unknown"
    device = headers.get("x-device")
    values = {}
    for part in ("source", "medium", "campaign", "content"):
        tag = headers.get("x-utm-" + part)
        allowed = os.getenv("DACHA_UTM_" + part.upper(), "").split(",")
        values["utm_" + part] = (
            "unattributed"
            if not tag
            else tag
            if tag in allowed and re.fullmatch("[a-z0-9_-]{1,40}", tag)
            else "other"
        )
    return dict(
        traffic_type=traffic,
        analytics_version=2 if headers.get("x-analytics-version") == "2" else 1,
        app_version="0.5.13",
        device=device if device in {"mobile", "tablet", "desktop"} else "unknown",
        **values,
    )
