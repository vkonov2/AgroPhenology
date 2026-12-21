"""Отчёт по уникальным визитам без идентификаторов и содержимого запросов."""

import argparse
import csv
import io
import json
from collections import Counter, defaultdict
from datetime import datetime
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

import sqlalchemy as sa
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ValidationError,
    field_validator,
    model_validator,
)

from . import catalog_db, db
from .report_metrics import EVENTS, QUALITY, SECTIONS, STAGE_NAMES, Totals, Visit
from .schemas import Slug

STAGES = {
    "calendar_view": "Открыли календарь",
    "forecast_click": "Запросили расчёт",
    "forecast_view": "Увидели результат",
    "week_open": "Открыли неделю",
    "disease_open": "Открыли описание болезни",
    "advice_open": "Открыли профилактику",
    "crop_change": "Изменили культуру",
    "location_change": "Изменили место",
    "interest_click": "Выбрали ответ",
    "error_view": "Увидели ошибку",
}
RATIOS = {
    "results_per_calendar": "Увидели результат среди открывших календарь",
    "advice_per_result": "Открыли профилактику среди увидевших результат",
    "multi_crop_per_result": "Рассчитали несколько культур среди увидевших результат",
    "positive_per_result": "Сохранили положительный ответ среди увидевших результат",
}


def summary(conn: sa.Connection, mode: str) -> dict:
    """Прежний SQL-отчёт --legacy без фильтров работает и на исходной схеме."""
    visits, events, snapshots, interests = db.visits, db.events, db.forecasts, db.interests
    v, e, f, i = visits.c, events.c, snapshots.c, interests.c
    # Сначала сворачиваем события и расчёты до одной строки на визит.
    stages = (
        sa.select(
            e.visit_id,
            *(sa.func.bool_or(e.name == n).label(n) for n in STAGES),
        )
        .group_by(e.visit_id)
        .subquery()
    )
    forecasts = (
        sa.select(
            f.visit_id,
            sa.func.count().label("total"),
            sa.func.count(f.crop_id.distinct()).label("crops"),
        )
        .group_by(f.visit_id)
        .subquery()
    )
    joined = (
        visits.outerjoin(stages, stages.c.visit_id == v.id)
        .outerjoin(forecasts, forecasts.c.visit_id == v.id)
        .outerjoin(interests, i.visit_id == v.id)
    )

    def count(condition):
        return sa.func.count().filter(condition)

    result = stages.c.forecast_view
    multi = forecasts.c.crops >= 2
    positive = i.choice == "interested"
    query = (
        sa.select(
            sa.func.count().label("visits"),
            sa.func.coalesce(sa.func.sum(forecasts.c.total), 0)
            .cast(sa.BigInteger)
            .label("forecasts"),
            sa.select(sa.func.count(f.crop_id.distinct()))
            .where(f.mode == mode)
            .scalar_subquery()
            .label("distinct_crops"),
            count(multi).label("multi_crop_visits"),
            sa.func.count(i.visit_id).label("interests"),
            count(positive).label("positive_interests"),
            *(count(stages.c[name]).label(name) for name in STAGES),
            count(result & stages.c.calendar_view).label("results_per_calendar"),
            count(result & stages.c.advice_open).label("advice_per_result"),
            count(result & multi).label("multi_crop_per_result"),
            count(result & positive).label("positive_per_result"),
            count(result & stages.c.calendar_view.is_not(True)).label("result_without_calendar"),
            count(i.visit_id.is_not(None) & result.is_not(True)).label("answer_without_result"),
        )
        .select_from(joined)
        .where(v.mode == mode)
    )
    return legacy_result(dict(conn.execute(query).mappings().one()))


def legacy_result(data):
    data["stages"] = {name: data.pop(name) for name in STAGES}
    data["diagnostics"] = {
        key: data.pop(key) for key in ("result_without_calendar", "answer_without_result")
    }
    ratios = {}
    for name in RATIOS:
        den = data["stages"]["calendar_view" if name == "results_per_calendar" else "forecast_view"]
        num = data.pop(name)
        ratios[name] = {"count": num, "base": den, "share": num / den if den else None}
    return {**data, "ratios": ratios}


def render(data: dict) -> str:
    lines = [f"Всего визитов — {data['visits']}"]
    lines.extend(f"  {title} — {data['stages'][name]}" for name, title in STAGES.items())
    lines.extend(
        [
            f"Расчётов — {data['forecasts']}",
            f"Разных культур — {data['distinct_crops']}",
            f"Визитов с двумя и более культурами — {data['multi_crop_visits']}",
            f"Сохранённых ответов — {data['interests']}",
            f"Положительных ответов — {data['positive_interests']}",
        ]
    )
    for name, title in RATIOS.items():
        ratio = data["ratios"][name]
        value = (
            "нет данных"
            if not ratio["base"]
            else (f"{ratio['count']} из {ratio['base']} ({ratio['share']:.1%})".replace(".", ","))
        )
        lines.append(f"{title} — {value}")
    diagnostics = data["diagnostics"]
    lines.extend(
        [
            f"Показ результата без отметки об открытии календаря — {diagnostics['result_without_calendar']}",
            f"Ответ без отметки о показе результата — {diagnostics['answer_without_result']}",
        ]
    )
    return "\n".join(lines)


MOSCOW = ZoneInfo("Europe/Moscow")
Tag = Annotated[str, Field(pattern=r"^[a-zA-Zа-яА-ЯёЁ0-9_][a-zA-Zа-яА-ЯёЁ0-9._+-]{0,63}$")]
VISIT_FILTERS = (
    "mode",
    "traffic_type",
    "analytics_version",
    "app_version",
    "device",
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_content",
)
ALL_GROUPS = {"mode": "all", "traffic_type": "all", "analytics_version": "all"}


class ReportFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")
    from_at: datetime | None = None
    to_at: datetime | None = None
    mode: Literal["historical", "demo", "all"] = "historical"
    traffic_type: Literal["external", "internal", "test", "unknown", "all"] = "external"
    analytics_version: Literal["1", "2", "all"] = "2"
    app_version: Tag | None = None
    device: Literal["mobile", "tablet", "desktop", "unknown"] | None = None
    utm_source: Tag | None = None
    utm_medium: Tag | None = None
    utm_campaign: Tag | None = None
    utm_content: Tag | None = None
    crop_id: Slug | None = None
    has_forecast: Literal["yes", "no"] | None = None
    context: Literal["reference", "historical", "calendar_only", "result"] | None = None

    @field_validator("from_at", "to_at", mode="before")
    @classmethod
    def parse_time(cls, value):
        if value is None:
            return value
        dt = datetime.fromisoformat(value) if isinstance(value, str) else value
        if not isinstance(dt, datetime) or not 1900 <= dt.year <= 9900:
            raise ValueError("Нужна дата либо дата и время")
        return dt.astimezone(MOSCOW) if dt.tzinfo else dt.replace(tzinfo=MOSCOW)

    @model_validator(mode="after")
    def check_range(self):
        if self.from_at and self.to_at and self.from_at >= self.to_at:
            raise ValueError("Проверьте границы периода")
        return self


def load_visits(conn, filters, end):
    """Отдельные проекции по 500 визитов. Не перемножаем события, ответы и снимки."""
    v = db.visits.c
    q = sa.select(v.id, v.created_at, v.expires_at, *(v[name] for name in VISIT_FILTERS)).where(
        v.created_at < end
    )
    if filters.from_at:
        q = q.where(v.created_at >= filters.from_at)
    for name in VISIT_FILTERS:
        value = getattr(filters, name)
        if value is not None and not (name in ALL_GROUPS and value == "all"):
            q = q.where(v[name] == (int(value) if name == "analytics_version" else value))
    for chunk in (
        conn.execute(q.order_by(v.id).execution_options(yield_per=500)).mappings().partitions(500)
    ):
        batch = {row["id"]: Visit(dict(row)) for row in chunk}

        def children(table, *columns, batch=batch):
            query = sa.select(*columns).where(
                table.c.visit_id.in_(batch.keys()), table.c.created_at < end
            )
            if table is db.events:
                query = query.where(
                    sa.or_(table.c.occurred_at.is_(None), table.c.occurred_at < end)
                )
            for row in conn.execute(query).mappings():
                yield batch[row["visit_id"]], dict(row)

        for visit, row in children(db.calendars, db.calendars):
            visit.calendars[row["id"]] = row
        f = db.forecasts.c
        for visit, row in children(
            db.forecasts, f.id, f.visit_id, f.request_id, f.calendar_id, f.cell_id, f.crop_id
        ):
            visit.forecasts[row["id"]] = row
        e = db.events.c
        for visit, row in children(
            db.events,
            e.name,
            e.visit_id,
            e.analytics_version,
            e.crop_id,
            e.forecast_id,
            e.occurred_at,
            e.seq,
            e.tab_id,
            e.flow_id,
            e.calendar_id,
            e.request_id,
            e.answer_request_id,
            e.props,
        ):
            row.update(row.pop("props"))
            visit.events.append(row)
        for visit, row in children(db.answer_history, db.answer_history):
            if row["delivered_at"] and row["delivered_at"] >= end:
                row["delivered_at"] = None
            visit.answers.append(row)
        # До миграции у ответов не было истории. Не восстанавливаем значение,
        # если последнее изменение произошло за пределами выбранного периода.
        missing = [
            vid for vid, v in batch.items() if v.meta["analytics_version"] == 1 and not v.answers
        ]
        if missing:
            i = db.interests.c
            fallback = sa.select(
                i.visit_id, i.forecast_id, i.calendar_id, i.choice, i.version
            ).where(i.visit_id.in_(missing), i.updated_at < end)
            for row in conn.execute(fallback).mappings():
                batch[row["visit_id"]].answers.append(dict(row))
        for visit in batch.values():
            if visit.answers:
                max(visit.answers, key=lambda a: a["version"])["latest"] = True
            yield visit


TREND_STAGES = ("calendar_view", "forecast_click", "forecast_view", "interest_click", "error_view")


def indicators(visit):
    """Факт действия хотя бы раз. Для конверсий по связанным цепочкам есть Totals."""
    names = {
        event["name"]
        for event in visit.events
        if event["analytics_version"] == visit.meta["analytics_version"]
    }
    answer = next((a for a in visit.answers if a.get("latest")), None)
    return {
        "visits": 1,
        "forecasts": len(visit.forecasts),
        "answered_visits": int(answer is not None),
        "positive_visits": int(bool(answer and answer["choice"] == "interested")),
        **{name: int(name in names) for name in STAGES},
    }


def trend(row):
    return {
        key: row[key]
        for key in ("visits", "forecasts", "answered_visits", "positive_visits", *TREND_STAGES)
    }


def timeline(days):
    # Пропуски не заполняем. Визит относится ко дню начала, даже если
    # его результат показан после полуночи.
    return [{"date": date, **trend(row)} for date, row in sorted(days.items())]


class Archive:
    """Та же семантика пересечений v1 для итогов, дат и культур в одном проходе."""

    def __init__(self):
        self.by_crop = defaultdict(Counter)
        self.days = defaultdict(Counter)
        self.counts = Counter()
        self.crops = set()

    def add(self, visit, date):
        row = indicators(visit)
        self.days[date].update(row)
        crops = {snapshot["crop_id"] for snapshot in visit.forecasts.values()}
        self.crops.update(crops)
        multi = len(crops) > 1
        viewed = row["forecast_view"]
        self.counts.update(row)
        self.counts.update(
            multi_crop_visits=multi,
            results_per_calendar=viewed and row["calendar_view"],
            advice_per_result=viewed and row["advice_open"],
            multi_crop_per_result=viewed and multi,
            positive_per_result=viewed and row["positive_visits"],
            result_without_calendar=viewed and not row["calendar_view"],
            answer_without_result=row["answered_visits"] and not viewed,
        )
        for crop in visit.crops():
            # Не относим действия без культуры сразу ко всем просмотренным.
            self.by_crop[crop].update(indicators(visit.subset(crop)))

    def build(self):
        names = (
            "visits",
            "forecasts",
            "multi_crop_visits",
            "result_without_calendar",
            "answer_without_result",
            *STAGES,
            *RATIOS,
        )
        return {
            **legacy_result(
                {
                    **{name: self.counts[name] for name in names},
                    "distinct_crops": len(self.crops),
                    "interests": self.counts["answered_visits"],
                    "positive_interests": self.counts["positive_visits"],
                }
            ),
            "daily": timeline(self.days),
            "by_crop": {k: trend(v) for k, v in sorted(self.by_crop.items())},
        }


def availability(conn, filters, end, totals):
    """Не интерпретировать отключённые шаги как отсутствие интереса.

    Историческую доступность устанавливаем консервативно. Если до конца
    периода был хотя бы один допуск, о показе судим только по журналу.
    """
    rev, status = catalog_db.revisions, catalog_db.reviews
    reviewed = (
        sa.select(rev.c.kind, rev.c.body["context"].astext)
        .select_from(rev.join(status))
        .where(
            status.c.status == "reviewed",
            status.c.created_at < end,
            rev.c.kind.in_(("advice", "use")),
        )
    )
    if filters.crop_id:
        reviewed = reviewed.where(rev.c.body["crop_id"].astext == filters.crop_id)
    enabled = set(conn.execute(reviewed).all())
    for group, rates in totals["metrics"].items():
        if group == "path":
            continue
        for key, metric in rates.items():
            reason = None
            if group in ("reference", "historical") and filters.mode == "historical":
                if (
                    key in ("products", "instructions")
                    and not metric["base"]
                    and ("use", None) not in enabled
                ):
                    reason = "В этом срезе нет проверенных применений"
                if (
                    key in ("advice_demand", "advice_open", "advice_reach")
                    and ("advice", group) not in enabled
                    and not rates["advice_demand"]["base"]
                ):
                    reason = "До конца периода нет проверенных советов для этой группы"
            if reason and not metric["unavailable"]:
                metric.update(unavailable=reason, share=None)


def report(conn: sa.Connection, filters: ReportFilters):
    """Один и тот же срез для терминала, таблицы и веб-страницы."""
    as_of = conn.scalar(sa.select(sa.func.now())).astimezone(MOSCOW)
    end = min(filters.to_at or as_of, as_of)
    catalog = dict(
        conn.execute(
            sa.select(db.crops.c.crop_id, db.crops.c.title).order_by(db.crops.c.position)
        ).all()
    )
    supported = set(conn.scalars(sa.select(db.forecast_support.c.crop_id)))
    all_visits = Totals()
    by_crop = defaultdict(Totals)
    segments = {
        "by_source": "utm_source",
        "by_device": "device",
        "by_version": "app_version",
    }
    grouped = {name: defaultdict(Totals) for name in segments}
    traffic = Counter()
    days = defaultdict(Counter)
    old = {mode: Archive() for mode in ("demo", "historical")}
    model = {"yes": True, "no": False, None: None}[filters.has_forecast]
    for full in load_visits(conn, filters, end):
        # В архивном журнале нет ни доступности модели, ни контекста.
        if full.meta["analytics_version"] == 1 and (model is not None or filters.context):
            continue
        visit = full.subset(filters.crop_id, model, filters.context)
        if visit is None:
            continue
        meta = visit.meta
        traffic[(meta["mode"], meta["traffic_type"], meta["analytics_version"])] += 1
        date = meta["created_at"].astimezone(MOSCOW).date().isoformat()
        if meta["analytics_version"] == 1:
            old[meta["mode"]].add(visit, date)
            continue
        all_visits.add(visit, end)
        days[date].update(indicators(visit))
        for name, field in segments.items():
            grouped[name][meta[field]].add(visit, end)
        for crop in visit.crops():
            part = visit.subset(crop)
            if part:
                by_crop[crop].add(part, end)

    def scope(crop):
        # Общая активация пилота остаётся долей от всех визитов с формой.
        # Возможности ограничены только при явном выборе ветки или культуры.
        return crop in supported if crop in catalog else model

    selected = scope(filters.crop_id)
    totals = all_visits.build(selected, filters.context)
    availability(conn, filters, end, totals)
    return {
        "as_of": end.isoformat(),
        "timezone": "Europe/Moscow",
        "filters": filters.model_dump(mode="json", exclude_none=True),
        "catalog": catalog,
        **totals,
        "by_crop": {
            key: by_crop[key].compact(scope(key), filters.context) for key in sorted(by_crop)
        },
        "daily": timeline(days),
        **{
            name: {
                key: totals.compact(selected, filters.context)
                for key, totals in sorted(rows.items())
            }
            for name, rows in grouped.items()
        },
        "traffic": [
            {"mode": k[0], "traffic_type": k[1], "analytics_version": k[2], "visits": n}
            for k, n in sorted(traffic.items())
        ],
        "legacy": {mode: archive.build() for mode, archive in old.items()},
    }


def snapshot(filters):
    with db.engine.connect().execution_options(
        isolation_level="REPEATABLE READ", postgresql_readonly=True
    ) as conn:
        return report(conn, filters)


def percent(row):
    if row.get("unavailable"):
        return "Недоступно · " + row["unavailable"]
    if not row["base"]:
        return "Нет данных"
    return f"{row['count']} из {row['base']} ({row['share']:.1%})".replace(".", ",")


def text_report(data):
    lines = [f"Срез на {data['as_of']} · Москва", json.dumps(data["filters"], ensure_ascii=False)]
    n = data["counts"]
    lines.append(
        f"Визитов v2 — {n['visits']}, незавершённых — {n['unfinished']}, расчётов — {n['forecasts']}"
    )
    if n["fixture_visits"]:
        lines.append(
            f"Включены тестовые визиты V1–V6 — {n['fixture_visits']}. Не оценивайте спрос по этому срезу."
        )
    lines.append(f"Ответили — {n['answered_visits']}, положительно — {n['positive_visits']}")
    for section, (title, labels) in SECTIONS.items():
        lines.append("\n" + title)
        lines.extend(
            f"  {label} — {percent(data['metrics'][section][name])}"
            for name, label in labels.items()
        )
    t = data["timing"]
    lines.append(
        f"Время до результата, с · медиана {t['seconds_p50'] if t['included'] else 'Нет данных'}, p90 {t['seconds_p90'] if t['included'] else 'Нет данных'}, учтено {t['included']}, исключено {t['excluded']}"
    )
    lines.append("\nПуть посетителей · события / визиты")
    lines.extend(
        f"  {label} — {data['stages'][name]['events']} / {data['stages'][name]['visits']}"
        for name, label in EVENTS.items()
    )
    lines.append("\nОшибки")
    lines.extend(
        f"  {label} — {percent(data['errors'][name])}" for name, label in STAGE_NAMES.items()
    )
    lines.extend(f"  {r['stage']} · {r['code']} — {percent(r)}" for r in data["error_codes"])
    lines.extend(f"  {r['context']} · {r['product_id']} — {percent(r)}" for r in data["products"])
    lines.append("\nДиагностика · визиты")
    lines.extend(f"  {label} — {data['diagnostics'][name]}" for name, label in QUALITY.items())
    for r in data["traffic"]:
        lines.append(
            f"  {r['mode']} · {r['traffic_type']} · v{r['analytics_version']} — {r['visits']}"
        )
    for key, label in (
        ("by_crop", "Культура"),
        ("by_source", "Источник"),
        ("by_device", "Устройство"),
        ("by_version", "Версия сайта"),
    ):
        lines.append("\n" + label)
        for name, row in data[key].items():
            lines.append(
                f"  {data['catalog'].get(name, name) if key == 'by_crop' else name} · визитов {row['visits']} · активация {percent(row['activation'])}"
            )
    for mode, legacy in data["legacy"].items():
        if legacy["visits"]:
            lines.append(f"\nАрхив v1 · {mode}\n" + render(legacy))
    return "\n".join(lines)


def csv_report(data):
    """Тот же набор агрегатов. Текстовые поля в CSV безопасны для импорта в таблицу."""
    stream = io.StringIO()
    writer = csv.writer(stream, delimiter=";")
    writer.writerow(
        ["Блок", "Разрез", "Показатель", "Значение", "Числитель", "Знаменатель", "Доля", "Причина"]
    )

    def safe(value):
        if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@", "\t", "\r")):
            return "'" + value
        return value

    def walk(path, value):
        if isinstance(value, list):
            for i, element in enumerate(value):
                walk([*path, str(i + 1)], element)
        elif isinstance(value, dict) and set(value) >= {"count", "base", "share"}:
            writer.writerow(
                [
                    safe(path[0]),
                    safe(" · ".join(path[1:-1])),
                    safe(path[-1]),
                    "",
                    value["count"],
                    value["base"],
                    value["share"],
                    safe(value.get("unavailable")),
                ]
            )
            for k, v in value.items():
                if k not in ("count", "base", "share", "unavailable"):
                    walk([*path, k], v)
        elif isinstance(value, dict):
            for k, v in value.items():
                walk([*path, k], v)
        else:
            writer.writerow(
                [
                    safe(path[0]),
                    safe(" · ".join(path[1:-1])),
                    safe(path[-1]),
                    safe(value),
                    "",
                    "",
                    "",
                    "",
                ]
            )

    walk([], data)
    return stream.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    fmt = parser.add_mutually_exclusive_group()
    fmt.add_argument("--json", action="store_true")
    fmt.add_argument("--csv", action="store_true")
    parser.add_argument("--legacy", action="store_true", help="Прежние два отчёта, без фильтров")
    parser.add_argument(
        "--all",
        action="store_true",
        help="Включить внутренние, тестовые и неизвестные визиты обоих режимов и версий",
    )
    for key in ReportFilters.model_fields:
        parser.add_argument("--" + key.replace("_", "-"))
    opts = parser.parse_args()
    args = {k: getattr(opts, k) for k in ReportFilters.model_fields if getattr(opts, k) is not None}
    if opts.legacy:
        if args or opts.all or opts.csv:
            parser.error("--legacy поддерживает только --json")
        with db.engine.connect() as conn:
            data = {mode: summary(conn, mode) for mode in ("demo", "historical")}
        print(
            json.dumps(data)
            if opts.json
            else "Демо · условные данные\n"
            + render(data["demo"])
            + "\nИсторический режим\n"
            + render(data["historical"])
        )
        return
    try:
        filters = ReportFilters(**{**(ALL_GROUPS if opts.all else {}), **args})
    except ValidationError:
        parser.error("Проверьте даты и фильтры")
    result = snapshot(filters)
    print(
        json.dumps(result, ensure_ascii=False)
        if opts.json
        else csv_report(result)
        if opts.csv
        else text_report(result)
    )


if __name__ == "__main__":
    main()
