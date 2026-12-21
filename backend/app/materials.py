"""Проверка, публикация и отзыв отдельных редакций. В API нет пути записи."""

import argparse
import json
import os
import re
import unicodedata
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Literal, Self
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import sqlalchemy as sa
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StringConstraints,
    field_validator,
    model_validator,
)

from .catalog_import import decode
from .catalog_periods import WEATHER


def specific(value):
    if value.casefold() in {
        "-",
        "—",
        "?",
        "н/д",
        "нет данных",
        "неизвестно",
        "уточнить",
        "unknown",
        "null",
    }:
        raise ValueError("Уточните значение или документированную причину неприменимости")
    return value


Text = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=2000),
    AfterValidator(specific),
]
Key = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{0,62}$")]
Revision = Annotated[int, Field(strict=True, ge=1)]
Kind = Literal["issue", "advice", "ingredient", "product", "use"]


def today():
    return datetime.now(ZoneInfo("Europe/Moscow")).date()


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Evidence(Strict):
    url: Text
    version: Text
    section: Text

    @field_validator("url")
    @classmethod
    def https(cls, value):
        link = urlsplit(value)
        if (
            link.scheme != "https"
            or not link.hostname
            or link.username
            or link.password
            or any(ch.isspace() for ch in value)
        ):
            raise ValueError("Нужна прямая ссылка HTTPS")
        return value


class Ref(Strict):
    item_id: Key
    revision: Revision


class Pair(Strict):
    crop_id: Key
    issue_id: Key


class Description(Pair):
    summary: Text
    symptoms: list[Text]
    consequences: Text | None = None


class Ingredient(Strict):
    title: Text
    aliases: list[Text]
    organism: Text | None = None
    strain: Text | None = None
    activity: Text | None = None


class Component(Strict):
    substance: Ref
    quantity: Annotated[float, Field(gt=0, allow_inf_nan=False, strict=True)]
    unit: Text


class Product(Strict):
    title: Text
    category: Literal["biological", "chemical"]
    form: Text
    composition: list[Component] = Field(min_length=1)
    registrant: Text
    registration: Text
    registered: StrictBool
    valid_from: date
    valid_until: date
    registry: Evidence
    instruction: Evidence
    source_ref: Text

    @model_validator(mode="after")
    def check(self) -> Self:
        if self.valid_until < self.valid_from or self.instruction.url == self.registry.url:
            raise ValueError("Неверный срок или отсутствует отдельная инструкция")
        return self


class Use(Pair):
    product: Ref
    lph: StrictBool
    ground: Literal["open", "protected", "both"]
    # Сопоставление с назначением культуры в каталоге, включая репку из севка.
    purpose_id: Key
    purpose: Text
    requires_variety: StrictBool
    requires_actual_phase: StrictBool
    stages: Text
    method: Text
    rate: Text
    unit: Text
    frequency: Text
    intervals: Text
    waiting: Text
    reentry: Text
    people: Text
    pollinators: Text
    environment: Text


class Advice(Pair):
    context: Literal["historical", "reference"]
    compatible_data_versions: list[Text]
    checks: list[Text]
    actions: list[Text]
    uses: list[Ref]
    level: Literal["rare", "recurring", "frequent"] | None = None
    phase_id: Key | None = None
    start: date | None = None
    end: date | None = None

    @model_validator(mode="after")
    def check(self) -> Self:
        if not (self.checks or self.actions):
            raise ValueError("Нужны самостоятельные меры наблюдения или ухода")
        if self.context == "reference":
            if self.level or self.uses or self.start or self.end:
                raise ValueError("Справка не назначает обработки или работы по конкретной неделе")
        elif not self.compatible_data_versions or WEATHER.get(self.crop_id) != self.issue_id:
            raise ValueError("Нужна поддерживаемая связь и версии погодных данных")
        if (self.start is None) != (self.end is None) or self.start and self.end < self.start:
            raise ValueError("Проверьте границы периода")
        return self


SCHEMAS = {
    "ingredient": Ingredient,
    "product": Product,
    "use": Use,
    "issue": Description,
    "advice": Advice,
}


class Decision(Ref):
    kind: Kind
    status: Literal["draft", "needs_review", "reviewed", "withdrawn", "demo"]
    reviewer: Text
    reason: Text
    checked_at: date | None = None
    next_check: date | None = None
    sources: list[Evidence] = Field(default_factory=list)
    body: Ingredient | Product | Use | Description | Advice | None = None

    @model_validator(mode="after")
    def check(self) -> Self:
        if self.status in ("draft", "demo"):
            if not isinstance(self.body, SCHEMAS[self.kind]):
                raise ValueError("Содержимое не соответствует типу редакции")
        elif self.body is not None:
            raise ValueError("При смене статуса нельзя менять содержимое")
        if self.status == "reviewed" and not (
            self.sources
            and self.checked_at
            and self.next_check
            and self.checked_at <= today() < self.next_check
        ):
            raise ValueError("Укажите подтверждающие источники, дату проверки и следующей сверки")
        return self


class Batch(Strict):
    version: Text
    decisions: list[Decision] = Field(min_length=1)


TRANSITIONS = {
    None: {"draft", "demo"},
    "draft": {"needs_review", "withdrawn"},
    "needs_review": {"reviewed", "withdrawn"},
    "reviewed": {"withdrawn"},
    "withdrawn": set(),
    "demo": set(),
}


def test_materials_allowed(conn):
    return (
        (conn.engine.url.database or "").endswith("_test")
        and os.getenv("DACHA_TRAFFIC_TYPE", "").strip().casefold() != "external"
    )


# Проверяем фразы целиком. «Тестовый контроль почвы» и «демонстрирует признаки»
# не являются метками демонстрационного материала.
TEST_MARKER = re.compile(
    r"\b(?:демо(?:(?:режим|верси)[а-я]*)?|заглушка|demo|mock|fixture|placeholder|lorem\s+ipsum)\b"
    r"|^\s*(?:тест|test|sample|example|dummy|демонстрация)\s*$"
    r"|\[\s*(?:тест|test)\s*\]"
    r"|\b(?:пример\s+данных|данные\s+для\s+(?:примера|показа|теста|демонстрации))\b"
    r"|\b(?:демонстрационн|тестов|учебн|условн)[а-я]*\W+"
    r"(?:данн|сведени|пример|материал|режим|набор|карточк|верси|расч[её]т|сигнал|значени)[а-я]*\b"
    r"|\b(?:test|dummy|sample|fake)\W+(?:only|data|dataset|mode|content|example)\b"
    r"|(?:\.invalid|\.test|\.example|\blocalhost|\bexample\.(?:com|net|org))(?=[:/?#\s]|$)"
)


def only_for_test(value):
    if isinstance(value, dict):
        return any(only_for_test(v) for v in value.values())
    if isinstance(value, (list, tuple)):
        return any(only_for_test(v) for v in value)
    if not isinstance(value, str):
        return False
    text = unicodedata.normalize("NFKC", value).casefold().replace("_", " ")
    return TEST_MARKER.search(text) is not None


def valid_body(conn, version, body):
    from . import catalog_db as t

    if isinstance(body, Pair):
        c = t.crop_issues.c
        if not conn.scalar(
            sa.select(
                sa.exists().where(
                    c.version == version, c.crop_id == body.crop_id, c.issue_id == body.issue_id
                )
            )
        ):
            raise ValueError("Нет связи культуры и проблемы в этой версии")
    if isinstance(body, Product):
        synthetic = body.title.startswith("[ТЕСТ]") and body.source_ref == "test_only"
        if synthetic and not test_materials_allowed(conn):
            raise ValueError("Используйте тестовую базу")
        c = t.candidates.c
        if not synthetic and not conn.scalar(
            sa.select(
                sa.exists().where(
                    c.version == version, c.title == body.title, c.source_ref == body.source_ref
                )
            )
        ):
            raise ValueError("Сверьте название и исходную запись кандидата")
    if isinstance(body, Use):
        refs = [("product", body.product)]
    elif isinstance(body, Product):
        refs = [("ingredient", part.substance) for part in body.composition]
    elif isinstance(body, Advice):
        refs = [("use", link) for link in body.uses]
    else:
        refs = []
    c = t.revisions.c
    for kind, ref in refs:
        if not conn.scalar(
            sa.select(
                sa.exists().where(
                    c.version == version,
                    c.kind == kind,
                    c.item_id == ref.item_id,
                    c.revision == ref.revision,
                )
            )
        ):
            raise ValueError(f"Нет редакции {kind}/{ref.item_id}/{ref.revision}")


def apply_decisions(conn, batch: Batch):
    from . import catalog_db as t
    from .catalog import active_version

    conn.execute(sa.text("LOCK TABLE catalog_releases IN SHARE ROW EXCLUSIVE MODE"))
    if active_version(conn) != batch.version:
        raise ValueError("Версия календаря изменилась")
    # Демонстрационные сценарии с зарезервированными ссылками и маркером
    # нельзя загрузить рабочей командой. Для UI-теста есть отдельный стенд.
    allow_test = test_materials_allowed(conn)
    changes = 0
    for decision in batch.decisions:
        item = decision.model_dump(mode="json", exclude={"body"})
        identity = {k: item[k] for k in ("kind", "item_id", "revision")}
        existing = (
            conn.execute(sa.select(t.revisions).filter_by(**identity)).mappings().one_or_none()
        )
        if existing and existing["version"] != batch.version:
            raise ValueError("Нужна новая редакция для текущей версии")
        # Нужна проверка и для решения без body, если черновик перенесён с тестового стенда.
        # Отзыв всегда доступен, даже если в идентификаторе стоит тестовая пометка.
        if not allow_test and decision.status != "withdrawn" and (
            only_for_test(decision.model_dump(exclude={"status"}))
            or (existing and only_for_test(existing["body"]))
        ):
            raise ValueError("Тестовые материалы допустимы только в изолированной тестовой базе")
        if decision.body:
            value = decision.body.model_dump(mode="json")
            if existing and existing["body"] != value:
                raise ValueError("Изменения требуют новой редакции")
            if not existing:
                cols = t.revisions.c
                last = conn.scalar(
                    sa.select(sa.func.max(cols.revision)).where(
                        cols.kind == decision.kind, cols.item_id == decision.item_id
                    )
                )
                if decision.revision != (last or 0) + 1:
                    raise ValueError("Ревизии должны идти по порядку, начиная с 1")
                valid_body(conn, batch.version, decision.body)
                conn.execute(
                    t.revisions.insert().values(**identity, body=value, version=batch.version)
                )
        elif not existing:
            raise ValueError("Нет редакции для проверки")
        history = (
            conn.execute(sa.select(t.reviews).filter_by(**identity).order_by(t.reviews.c.id.desc()))
            .mappings()
            .all()
        )
        prior = next((v for v in history if v.status == decision.status), None)
        if prior:
            stored = {k: prior[k] for k in item}
            if json.loads(json.dumps(stored, default=str)) != item:
                raise ValueError("Повтор решения с разными параметрами")
            continue
        if decision.status not in TRANSITIONS[history[0].status if history else None]:
            raise ValueError("Недопустимый переход между статусами")
        conn.execute(
            t.reviews.insert().values(
                **{**item, "checked_at": decision.checked_at, "next_check": decision.next_check}
            )
        )
        changes += 1
    return changes


def published(conn, version):
    """Последняя опубликованная или отозванная редакция. Отзыв не оживляет старую."""
    from . import catalog_db as t

    r, v = t.reviews.c, t.revisions.c
    q = (
        sa.select(
            r.kind, r.item_id, r.revision, r.status, r.sources, r.checked_at, r.next_check, v.body
        )
        .select_from(t.reviews.join(t.revisions))
        .where(v.version == version, r.status.in_(("reviewed", "withdrawn")))
        .order_by(r.kind, r.item_id, r.revision.desc(), r.id.desc())
    )
    # Отзыв ещё не опубликованного черновика не относится к последнему выпуску.
    rows = conn.execute(q).mappings().all()
    published_keys = {(d.kind, d.item_id, d.revision) for d in rows if d.status == "reviewed"}
    visible, seen = {}, set()
    now = today()
    allow_test = test_materials_allowed(conn)
    for d in rows:
        key = (d.kind, d.item_id)
        if key in seen or (*key, d.revision) not in published_keys:
            continue
        seen.add(key)
        if d.status != "reviewed" or not d.checked_at <= now < d.next_check:
            continue
        # Даже восстановление тестовой копии в обычную БД не публикует тестовые карточки.
        if not allow_test and only_for_test((d.item_id, d.body, d.sources)):
            continue
        value = {
            "item_id": d.item_id,
            "revision": d.revision,
            "body": d.body,
            "checked_at": d.checked_at,
            "next_check": d.next_check,
            "sources": [s["url"] for s in d.sources],
        }
        if d.kind == "issue":
            key = ("issue", f"{d.body['crop_id']}:{d.body['issue_id']}")
        visible[key] = value
    return visible


def resolve(entries, kind, ref, until):
    value = entries.get((kind, ref["item_id"]))
    if value and value["revision"] == ref["revision"] and value["next_check"] > until:
        return value
    return None


def option(entries, link, crop, info, start, end):
    until = max(end, today())
    u = resolve(entries, "use", link, until)
    if not u or info["type"] == "disorder":
        return None
    rule = u["body"]
    if (
        rule["crop_id"] != crop
        or rule["issue_id"] != info["issue_id"]
        or not rule["lph"]
        or rule["purpose_id"] != crop
        or rule["ground"] not in ("open", "both")
        or rule["requires_actual_phase"]
        or rule["requires_variety"]
    ):
        return None
    p = resolve(entries, "product", rule["product"], until)
    if not p:
        return None
    product = p["body"]
    if (
        not product["registered"]
        or date.fromisoformat(product["valid_from"]) > min(start, today())
        or date.fromisoformat(product["valid_until"]) < until
    ):
        return None
    names, parts = [], []
    for component in product["composition"]:
        record = resolve(entries, "ingredient", component["substance"], until)
        if not record:
            return None
        ingredient = record["body"]
        title = ingredient["title"]
        if product["category"] == "biological" and ingredient["organism"]:
            title += (
                " ("
                + ", ".join(
                    filter(
                        None, [ingredient["organism"], ingredient["strain"], ingredient["activity"]]
                    )
                )
                + ")"
            )
        names.append(title)
        # Формат :g округляет уже проверенное количество до шести значащих цифр.
        amount = format(Decimal(str(component["quantity"])), "f").removesuffix(".0")
        parts.append(f"{title} {amount} {component['unit']}")
    limits = " · ".join(
        [
            rule["purpose"],
            "Для ЛПХ в открытом грунте",
            rule["stages"],
            f"Способ — {rule['method']}",
            f"Норма по инструкции — {rule['rate']} {rule['unit']}",
            f"Кратность — {rule['frequency']}",
            f"Интервалы — {rule['intervals']}",
            f"Ожидание — {rule['waiting']}",
            f"Выход — {rule['reentry']}",
            f"Для людей — {rule['people']}",
            f"Для опылителей — {rule['pollinators']}",
            f"Для окружающей среды — {rule['environment']}",
            f"Регистрация {product['registration']} до {product['valid_until']}",
        ]
    )
    item = {
        "product_id": p["item_id"],
        "title": product["title"],
        "form": product["form"],
        "composition": " + ".join(sorted(parts)),
        "restrictions": limits,
        "instruction_url": product["instruction"]["url"],
        "source": product["registry"]["url"],
        "checked_at": str(min(u["checked_at"], p["checked_at"])),
    }
    return names, item


def select_advice(entries, crop, info, forecast, week):
    context = "historical" if forecast else "reference"
    lo, hi = (date.fromisoformat(week[k]) for k in ("start", "end")) if week else (today(), today())
    matches = []
    reason = "not_reviewed"
    for (kind, _), data in entries.items():
        b = data["body"]
        if (
            kind != "advice"
            or b["context"] != context
            or (b["crop_id"], b["issue_id"]) != (crop, info["issue_id"])
        ):
            continue
        if forecast and forecast["data_version"] not in b["compatible_data_versions"]:
            reason = "version_mismatch"
            continue
        if (
            b["phase_id"]
            or (b["level"] and b["level"] != week["level"])
            or (b["start"] and (b["start"] > str(lo) or b["end"] < str(hi)))
            or data["next_check"] <= hi
        ):
            reason = "unavailable"
            continue
        matches.append(data)
    if not matches:
        return reason, None
    # Выбор по узкой применимости, затем по стабильному ID.
    d = min(matches, key=lambda r: (not r["body"]["level"], not r["body"]["start"], r["item_id"]))
    b = d["body"]
    options = {}
    ambiguous = set()
    if forecast:
        for use in b["uses"]:
            result = option(entries, use, crop, info, lo, hi)
            if result:
                _, item = result
                key = item["product_id"]
                if key in options and options[key] != result:
                    # Карточка одна на препарат. Не выбирать регламент по порядку строк.
                    ambiguous.add(key)
                options[key] = result
    for key in ambiguous:
        del options[key]
    substance_names = {name for names, _ in options.values() for name in names}
    return "available", {
        "advice_id": d["item_id"],
        "revision": d["revision"],
        "status": "reviewed",
        "checks": b["checks"],
        "actions": b["actions"],
        "sources": d["sources"],
        "active_substances": sorted(substance_names),
        "products": sorted(
            (item for _, item in options.values()),
            key=lambda p: (p["composition"].casefold(), p["title"].casefold()),
        ),
        "reason": "available",
        "note": ""
        if options
        else "Для этой культуры и проблемы пока нет проверенных препаратов в справочнике",
    }


def review_queue(conn):
    """Материалы для очной проверки. Выгрузка предназначена для редактора."""
    from . import catalog_db as t
    from .catalog import active_version
    from .catalog_review import concordance

    version = active_version(conn)
    c = t.sources.c
    rows = (
        conn.execute(sa.select(t.sources).where(c.version == version).order_by(c.source_ref))
        .mappings()
        .all()
    )
    pairs = conn.execute(
        sa.select(t.crop_issues)
        .where(t.crop_issues.c.version == version)
        .order_by(t.crop_issues.c.crop_id, t.crop_issues.c.issue_id)
    ).mappings()
    entries = published(conn, version)
    index = concordance(rows)
    items = []
    for pair in pairs:
        crop, issue = pair.crop_id, pair.issue_id
        refs = [r for r in rows if r.parsed.get("crop_id") == crop]
        missing = []
        if ("issue", f"{crop}:{issue}") not in entries:
            missing.append("Подтверждённое описание, признаки и последствия")
        choices = [
            v["body"]
            for (kind, _), v in entries.items()
            if kind == "advice" and v["body"]["crop_id"] == crop and v["body"]["issue_id"] == issue
        ]
        if not any(v["context"] == "reference" for v in choices):
            missing.append("Проверенные меры ухода")
        if WEATHER.get(crop) == issue and not any(v["context"] == "historical" for v in choices):
            missing.append("Проверенная профилактика для исторического сигнала")
        items.append(
            {
                "crop_id": crop,
                "issue_id": issue,
                "source_refs": [r.source_ref for r in refs],
                "matched_fragments": [
                    fragment
                    for fragment in index["protection"]
                    if fragment["crop_id"] == crop and issue in fragment["possible_issues"]
                ],
                "missing": missing,
                "questions": [
                    "Какая стадия и условия подтверждены?",
                    "Какие признаки, действия и ограничения подтверждают первоисточники?",
                ],
            }
        )
    candidates = conn.execute(
        sa.select(t.candidates)
        .where(t.candidates.c.version == version)
        .order_by(t.candidates.c.title)
    ).mappings()
    return {
        "version": version,
        "public": False,
        "pairs": items,
        "index": index,
        "candidates": [dict(item) for item in candidates],
        "product_questions": [
            "Какая именно форма, состав с концентрациями и регистрация действуют?",
            "Для каких культур, проблем и условий есть регламент ЛПХ?",
            "Подтверждены ли ограничения, сроки ожидания и выхода, инструкция и даты?",
        ],
        "required_fields": {k: f.model_json_schema()["required"] for k, f in SCHEMAS.items()},
        "sources": {r.source_ref: dict(r) for r in rows},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cli = parser.add_subparsers(dest="command", required=True)
    for name in ("schema", "queue", "history"):
        cli.add_parser(name)
    apply = cli.add_parser("apply")
    apply.add_argument("file", type=Path)
    apply.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    if args.command == "schema":
        result = Batch.model_json_schema()
    else:
        from . import catalog_db as t
        from .db import engine

        with engine.begin() as conn:
            if args.command == "queue":
                result = review_queue(conn)
            elif args.command == "history":
                result = [
                    dict(row)
                    for row in conn.execute(
                        sa.select(t.reviews, t.revisions.c.version)
                        .join(t.revisions)
                        .order_by(t.reviews.c.id)
                    ).mappings()
                ]
            else:
                batch = Batch.model_validate(decode(args.file.read_bytes()))
                n = apply_decisions(conn, batch)
                result = {"changes": n, "dry_run": args.dry_run, "version": batch.version}
                if args.dry_run:
                    conn.rollback()
    print(json.dumps(result, ensure_ascii=False, indent=2, default=str))


if __name__ == "__main__":
    main()
