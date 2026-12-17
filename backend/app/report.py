"""Отчёт по уникальным визитам без идентификаторов и содержимого запросов."""

import argparse
import json
from typing import get_args

import sqlalchemy as sa

from . import db
from .schemas import EventName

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
    v, e, f, i = db.visits.c, db.events.c, db.forecasts.c, db.interests.c
    # Сначала сворачиваем события и расчёты до одной строки на визит.
    stages = (
        sa.select(
            e.visit_id,
            *(sa.func.bool_or(e.name == n).label(n) for n in get_args(EventName)),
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
        db.visits.outerjoin(stages, stages.c.visit_id == v.id)
        .outerjoin(forecasts, forecasts.c.visit_id == v.id)
        .outerjoin(db.interests, i.visit_id == v.id)
    )

    def count(condition):
        return sa.func.count().filter(condition)

    result = stages.c.forecast_view
    multi = forecasts.c.crops >= 2
    positive = i.choice == "interested"
    query = (
        sa.select(
            sa.func.count().label("visits"),
            sa.func.coalesce(sa.func.sum(forecasts.c.total), 0).cast(sa.BigInteger).label("forecasts"),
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
    data = dict(conn.execute(query).mappings().one())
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
    lines.extend([
        f'Показ результата без отметки об открытии календаря — {diagnostics["result_without_calendar"]}',
        f'Ответ без отметки о показе результата — {diagnostics["answer_without_result"]}',
    ])
    return "\n".join(lines)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    with db.engine.connect() as conn:
        reports = {mode: summary(conn, mode) for mode in ("demo", "historical")}
    if args.json:
        print(json.dumps(reports))
    else:
        print("Демо · условные данные\n" + render(reports["demo"]))
        print("\nИсторический режим\n" + render(reports["historical"]))
