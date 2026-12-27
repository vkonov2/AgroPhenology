"""Транзакционная загрузка и публичные проекции сезонного справочника."""

from datetime import date

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import insert

from . import catalog_db as t
from . import db
from .catalog_import import BASE_VERSION, DV, digest
from .catalog_periods import CROPS, WEATHER, span

APPLICABILITY = "Сроки для открытого грунта средней полосы России. Они общие для всех районов."
MONTH_NAME = (
    "январь", "февраль", "март", "апрель", "май", "июнь",
    "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь",
)
MONTH = (
    "января",
    "февраля",
    "марта",
    "апреля",
    "мая",
    "июня",
    "июля",
    "августа",
    "сентября",
    "октября",
    "ноября",
    "декабря",
)

# Подписи для посетителя. Исходная запись и хеш выпуска сохраняются в базе.
CONDITIONS = {
    "перепады t °C": "перепады температуры",
    "жара, нехватка Ca": "жара и нехватка кальция",
    "жара, дефицит Ca": "жара и дефицит кальция",
    "цветение одуванчика/вишни": "цветение одуванчика или вишни",
    "зеленый конус": "зелёный конус",
}
CARE_CONDITIONS = {
    ("onion", "Формирование головки"): "С середины июня, при формировании головки",
    ("winter_garlic", "Формирование головки"): "С середины июня, при формировании головки",
    ("winter_garlic", "Начало роста"): "В начале роста, по талому снегу или влажной почве",
    ("gooseberry", "После сбора ягод"): "В конце июля, после сбора ягод",
    ("currant", "После сбора ягод"): "В конце июля, после сбора ягод",
    ("gooseberry", "Мульчирование и полив"): "В октябре, мульчирование и полив",
    ("currant", "Мульчирование и полив"): "В октябре, мульчирование и полив",
    ("plum", "Мульчирование и полив"): "В октябре, полив, мульчирование и побелка",
    ("pear", "Мульчирование и полив"): "В октябре, полив, мульчирование и побелка",
}
# ДВ C7:C8, C12:C15. Внутри общего периода строки указан более узкий срок.
# Сохраняем точность исходника: границы декад нужны для отметок в сетке.
CARE_WINDOWS = {
    "Формирование головки": (span("июнь"), span("сер. июня – кон. июня")),
    "После сбора ягод": (span("июль"), span("кон. июля")),
    "Мульчирование и полив": (span("сентябрь – октябрь"), span("октябрь")),
}


def _readable(row, crop_id=None):
    if "condition" not in row:
        return row
    if row.get("kind") == "care":
        detail = CARE_CONDITIONS.get((crop_id, row["condition"]))
        if not detail:
            return row
        if window := CARE_WINDOWS.get(row["condition"]):
            original, narrowed = window
            if (
                row["content_version"] != BASE_VERSION
                or not row["source_ref"].startswith(f"{DV}!C")
                or any(row.get(k) != v for k, v in original.items())
            ):
                return row
            return {**row, **narrowed, "condition": detail}
        return {**row, "condition": detail}
    # У луковой мухи уточнение поколения предшествует условию цветения.
    parts = row["condition"].split(" · ")
    return {**row, "condition": " · ".join(CONDITIONS.get(p, p) for p in parts)}


def active_version(conn):
    return conn.scalar(sa.select(t.releases.c.version).where(t.releases.c.active))


def install(conn, package, *, startup=False) -> bool:
    # Не даём двум импортам переключить выпуск одновременно.
    conn.execute(sa.text("LOCK TABLE catalog_releases IN SHARE ROW EXCLUSIVE MODE"))
    if startup and active_version(conn):
        return False
    version = package["version"]
    checksum = digest(package)
    old = conn.scalar(sa.select(t.releases.c.digest).where(t.releases.c.version == version))
    if old and old != checksum:
        raise ValueError(f"{version}: содержимое версии изменилось, задайте новую версию")
    if old and active_version(conn) == version:
        return False

    pairs = dict(
        conn.execute(sa.select(db.forecast_support.c.crop_id, db.forecast_support.c.disease_id))
        .tuples()
        .all()
    )
    if pairs != WEATHER:
        raise ValueError("Сначала загрузите шесть исходных расчётов через app.seed")
    if not old:
        conn.execute(
            t.releases.insert().values(
                version=version, hashes=package["hashes"], digest=checksum, active=False
            )
        )
        conn.execute(
            insert(db.crops).on_conflict_do_nothing(),
            [
                {"crop_id": k, "title": title, "disease_id": None, "position": i}
                for i, (k, (title, _)) in enumerate(CROPS.items())
                if k not in WEATHER
            ],
        )
        for name in ("sources", "calendars", "issues", "crop_issues", "candidates"):
            if not package[name]:
                continue
            table = getattr(t, name)
            conn.execute(table.insert(), [dict(version=version, **v) for v in package[name]])
    conn.execute(t.releases.update().where(t.releases.c.active).values(active=False))
    conn.execute(t.releases.update().where(t.releases.c.version == version).values(active=True))
    return not old


def seed_catalog(conn):
    if not active_version(conn):
        from .season_2027 import release

        install(conn, release(), startup=True)


def crop_meta(conn):
    c = t.calendars.c
    rows = conn.execute(
        sa.select(c.crop_id, c.title, c.aliases).where(c.version == active_version(conn))
    )
    return {
        r.crop_id: {"title": r.title, "aliases": r.aliases, "reference_available": True}
        for r in rows
    }


def _issues(conn, version, crop_id):
    c, d = t.crop_issues.c, t.issues.c
    query = (
        sa.select(c.issue_id, d.title, d.type, c.condition)
        .join_from(t.crop_issues, t.issues)
        .where(c.version == version, c.crop_id == crop_id)
        .order_by(d.title)
    )
    return {
        r.issue_id: _readable({k: v for k, v in r.items() if v})
        for r in conn.execute(query).mappings()
    }


def _layers(conn, version, crop_id):
    c = t.calendars.c
    rows = conn.scalar(sa.select(c.layers).where(c.version == version, c.crop_id == crop_id))
    return [_readable(row, crop_id) for row in rows or ()]


def _reference(layer):
    a, b = (date.fromisoformat(layer[k]) for k in ("start", "end"))

    def boundary(day, precision):
        month = MONTH[day.month - 1]
        if precision == "месяц":
            return MONTH_NAME[day.month - 1]
        if precision.endswith(" месяца"):
            return precision.replace("месяца", month)
        if precision == "декада":
            return f"{min(3, (day.day + 9) // 10)}-я декада {month}"
        return f"{day.day} {month}"

    labels = layer["precision"].split(" — ")
    start, end = boundary(a, labels[0]), boundary(b, labels[-1])
    period = start if start == end else f"{start} – {end}"
    return f"Примерный срок наблюдения — {period}."


def _published(conn, version):
    if not conn.scalar(sa.select(sa.exists().where(t.reviews.c.status == "reviewed"))):
        return {}
    from .materials import published

    return published(conn, version)


def _material(entries, crop, issue_info, *, forecast=None, week=None):
    if forecast is not None:
        if forecast["mode"] != "historical" or WEATHER.get(crop) != issue_info["issue_id"]:
            return "unavailable", None
        if not week or week["level"] == "insufficient" or week["valid"] < 3:
            return "insufficient_data", None
        if week["level"] not in {"rare", "recurring", "frequent"} or not week["hits"]:
            return "no_signal", None
    if entries:
        from .materials import select_advice

        return select_advice(entries, crop, issue_info, forecast, week)
    return "not_reviewed", None


def _availability(issue_id, has_period, has_description, reason, week=None):
    item = {
        "issue_id": issue_id,
        "can_open_issue": has_period or has_description,
        "has_description": has_description,
        "can_open_advice": reason == "available",
        "reason": reason,
    }
    if week:
        item["week_start"] = week["start"]
    return item


def calendar(conn, crop_id):
    version = active_version(conn)
    layers = _layers(conn, version, crop_id)
    issues = _issues(conn, version, crop_id)
    dated = {layer["issue_id"] for layer in layers if "issue_id" in layer}
    entries = _published(conn, version)
    availability = []
    for key, info in issues.items():
        reason, _ = _material(entries, crop_id, info)
        described = ("issue", f"{crop_id}:{key}") in entries
        availability.append(_availability(key, key in dated, described, reason))
    return {
        "content_version": version,
        "applicability": APPLICABILITY,
        "layers": layers,
        "issues": list(issues.values()),
        "availability": availability,
    }


def issue(conn, crop_id, issue_id, include_advice=False):
    version = active_version(conn)
    info = _issues(conn, version, crop_id).get(issue_id)
    if not info:
        return None
    item = dict(info)
    layers = _layers(conn, version, crop_id)
    layer = next((l for l in layers if l.get("issue_id") == issue_id), None)
    if layer:
        item.update(
            summary=_reference(layer),
            sources=["Календарь наблюдений для средней полосы, сезон 2027"],
        )
        if info.get("condition"):
            item["summary"] += " Ориентир — " + info["condition"] + "."
    entries = _published(conn, version)
    editorial = entries.get(("issue", f"{crop_id}:{issue_id}"))
    if editorial:
        body = editorial["body"]
        item.update(
            summary=body["summary"], symptoms=body["symptoms"], sources=editorial["sources"]
        )
        if body.get("consequences"):
            item["summary"] += " " + body["consequences"]
    if include_advice:
        reason, detail = _material(entries, crop_id, info)
        item["advice"] = detail or unavailable(reason)
    return item


def availability(conn, result):
    version, crop, key = active_version(conn), result["crop_id"], result["disease_id"]
    info = _issues(conn, version, crop).get(key)
    entries = _published(conn, version)
    dated = any(layer.get("issue_id") == key for layer in _layers(conn, version, crop))
    described = ("issue", f"{crop}:{key}") in entries
    items = []
    for week in result["weeks"]:
        reason = "unavailable"
        if info:
            reason, _ = _material(entries, crop, info, forecast=result, week=week)
        items.append(_availability(key, dated, described, reason, week))
    return items


def unavailable(reason):
    return {
        "actions": [],
        "checks": [],
        "active_substances": [],
        "sources": [],
        "products": [],
        "note": "",
        "status": "unavailable",
        "reason": reason,
    }


def advice(conn, result, week_start):
    from .season_2027 import VERSION as DV_VERSION

    version, crop, key = active_version(conn), result["crop_id"], result["disease_id"]
    week = next((w for w in result["weeks"] if w["start"] == week_start), None)
    info = _issues(conn, version, crop).get(key)
    if not info or not week:
        return unavailable("unavailable")
    reason, detail = _material(_published(conn, version), crop, info, forecast=result, week=week)
    if detail and version == DV_VERSION:
        # Даже если в эту редакцию добавят проверку применения, она не должна
        # автоматически включить выдачу торговых марок в карточке недели.
        return {**detail, "products": []}
    return detail or unavailable(reason)
