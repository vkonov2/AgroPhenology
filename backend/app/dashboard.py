"""Внутренний отчёт. Защита одинакова для страницы, JSON и CSV."""

import os
from datetime import datetime
from html import escape
from pathlib import Path
from secrets import compare_digest
from typing import Annotated, Literal
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.routing import APIRoute
from fastapi.security import HTTPBasic
from pydantic import BaseModel, model_validator

from . import report
from .report_metrics import EVENTS, QUALITY, SECTIONS, STAGE_NAMES

PAGE = "/internal/analytics"
ENDPOINT = "/api/v1/analytics/report"
PASSWORD_ENV = "DACHA_ANALYTICS_PASSWORD"
login = HTTPBasic(auto_error=False, realm="Digital Dacha")
STYLE = Path(__file__).with_suffix(".css").read_text(encoding="utf-8")
HEADERS = {
    "Cache-Control": "private, no-store",
    "Vary": "Authorization",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "X-Robots-Tag": "noindex, nofollow",
    "Referrer-Policy": "no-referrer",
}


class ProtectedRoute(APIRoute):
    # Проверяем допуск до разбора параметров, обращения к базе и рендера.
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def secured(request: Request):
            secret = os.environ.get(PASSWORD_ENV, "")
            if (
                len(secret) < 16
                or not secret.isascii()
                or not secret.isprintable()
                or not secret.strip()
            ):
                return Response(status_code=404, headers=HEADERS)
            auth = await login(request)
            if not auth or not compare_digest(auth.password, secret) or auth.username != "team":
                return Response(
                    status_code=401,
                    headers={**HEADERS, "WWW-Authenticate": 'Basic realm="Digital Dacha"'},
                )
            if len(request.query_params) != len(request.query_params.multi_items()):
                return JSONResponse(
                    {"error": {"code": "INVALID_QUERY", "message": "Параметр передан дважды"}},
                    422,
                    headers=HEADERS,
                )
            response = await handler(request)
            response.headers.update(HEADERS)
            return response

        return secured


router = APIRouter(route_class=ProtectedRoute, dependencies=[Depends(login)])


class ReportQuery(report.ReportFilters):
    format: Literal["json", "csv"] = "json"

    @model_validator(mode="before")
    @classmethod
    def empty_fields(cls, raw):
        # Обычная HTML-форма посылает пустые строки для всех необязательных полей.
        return {k: v for k, v in raw.items() if not (v == "" and k in cls.model_fields)}


class Rate(BaseModel):
    count: int
    base: int
    share: float | None
    unavailable: str | None = None


class Stage(BaseModel):
    events: int
    visits: int


class ReportSnapshot(BaseModel):
    as_of: datetime
    timezone: str
    filters: dict[str, str]
    catalog: dict[str, str]
    counts: dict[str, int]
    stages: dict[str, Stage]
    metrics: dict[str, dict[str, Rate]]
    timing: dict[str, float | int | None]
    diagnostics: dict[str, int]
    errors: dict[str, Rate]
    error_codes: list[dict[str, str | int | float | None]]
    products: list[dict[str, str | int | float | None]]
    by_crop: dict[str, dict[str, int | Rate]]
    by_source: dict[str, dict[str, int | Rate]]
    traffic: list[dict[str, str | int]]
    legacy: dict[str, dict]


@router.get(
    ENDPOINT,
    response_model=ReportSnapshot,
    summary="Отчёт команды по визитам",
    responses={
        200: {"content": {"text/csv": {"schema": {"type": "string"}}}},
        401: {"description": "Требуется вход команды"},
        404: {"description": "Доступ отключён"},
    },
)
def download(query: Annotated[ReportQuery, Query()]):
    data = report.snapshot(report.ReportFilters(**query.model_dump(exclude={"format"})))
    if query.format == "csv":
        return Response(
            "\ufeff" + report.csv_report(data),
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="dacha.csv"'},
        )
    return JSONResponse(data, headers={"Content-Disposition": 'attachment; filename="dacha.json"'})


@router.get(PAGE, response_class=HTMLResponse, include_in_schema=False)
def dashboard(query: Annotated[ReportQuery, Query()]):
    return HTMLResponse(
        page(report.snapshot(report.ReportFilters(**query.model_dump(exclude={"format"}))))
    )


FIELDS = {
    "from_at": "С даты · МСК",
    "to_at": "До даты, не включая",
    "mode": "Режим",
    "traffic_type": "Трафик",
    "analytics_version": "Схема событий",
    "app_version": "Версия сайта",
    "device": "Устройство",
    "crop_id": "Культура",
    "has_forecast": "Погодная модель",
    "context": "Контекст",
    "utm_source": "Источник",
    "utm_medium": "Канал",
    "utm_campaign": "Кампания",
    "utm_content": "Вариант объявления",
}
SELECTS = {
    "mode": {"historical": "По погоде", "demo": "Демо", "all": "Все"},
    "traffic_type": {
        "external": "Внешний",
        "internal": "Внутренний",
        "test": "Тестовый",
        "unknown": "Неизвестный",
        "all": "Все",
    },
    "analytics_version": {"2": "Текущая · v2", "1": "Архив · v1", "all": "Все"},
    "device": {
        "": "Все",
        "mobile": "Телефон",
        "tablet": "Планшет",
        "desktop": "Компьютер",
        "unknown": "Не указано",
    },
    "has_forecast": {"": "Все", "yes": "Есть", "no": "Нет"},
    "context": {
        "": "Все",
        "reference": "Справка",
        "historical": "После расчёта",
        "result": "Вопрос о результате",
        "calendar_only": "Вопрос без модели",
    },
}
DIAGNOSTIC = PAGE + "?" + urlencode(report.ALL_GROUPS)


def form(data):
    fields = []
    active = []
    options = {**SELECTS, "crop_id": {"": "Все", "unknown": "Не выбрана", **data["catalog"]}}
    for name, title in FIELDS.items():
        value = data["filters"].get(name, "")
        if name in options:
            variants = options[name]
            choices = "".join(
                f'<option value="{escape(k)}" {"selected" if value == k else ""}>{escape(s)}</option>'
                for k, s in variants.items()
            )
            widget = f'<select name="{name}">{choices}</select>'
            shown = variants.get(value, value)
        elif name.endswith("_at"):
            local = datetime.fromisoformat(value).replace(tzinfo=None) if value else None
            shown = local.strftime("%d.%m.%Y %H:%M") if local else ""
            widget = f'<input type="datetime-local" step="any" name="{name}" value="{local.isoformat() if local else ""}">'
        else:
            shown = value
            widget = (
                f'<input name="{name}" value="{escape(value)}" maxlength="64" placeholder="Все">'
            )
        fields.append(f"<label>{title}{widget}</label>")
        if value and shown:
            active.append(f"<span>{title} · {escape(shown)}</span>")
    return f"""<details class="filter"><summary>Фильтры и период</summary>
      <form method="get" action="{PAGE}"><div class="fields">{"".join(fields)}</div>
      <div class="actions"><button type="submit">Применить</button><a href="{PAGE}">Сбросить</a></div>
      </form></details><div class="chips">{"".join(active)}</div>"""


def table(heads, rows):
    notes = {}

    def cell(value):
        if not isinstance(value, dict):
            return f"<td>{escape(str(value))}</td>"
        reason = value.get("unavailable")
        if reason:
            number = notes.setdefault(reason, len(notes) + 1)
            return (
                f'<td class="metric" title="{escape(reason)}">'
                f'Недоступно<sup>{number}</sup></td>'
            )
        if not value["base"]:
            return '<td class="metric">Нет данных</td>'
        return (
            f'<td class="metric"><strong>{share(value)}</strong>'
            f'<small>{fraction(value)}</small></td>'
        )

    headers = "".join(f'<th scope="col">{escape(h)}</th>' for h in heads)
    body = "".join(
        '<tr><th scope="row">'
        + escape(str(name))
        + "</th>"
        + "".join(cell(v) for v in values)
        + "</tr>"
        for name, *values in rows
    )
    if not body:
        return "<p>Нет данных</p>"
    legend = "".join(f"<li>{escape(reason)}</li>" for reason in notes)
    if legend:
        legend = f'<ol class="notes">{legend}</ol>'
    return (
        f'<div class="wide" role="region" aria-label="{escape(heads[0])}" tabindex="0">'
        f"<table><thead><tr>{headers}</tr></thead><tbody>{body}</tbody></table></div>{legend}"
    )


def share(metric):
    if metric.get("unavailable"):
        return "Недоступно"
    return f"{metric['share']:.1%}".replace(".", ",") if metric["base"] else "Нет данных"


def fraction(metric):
    if metric.get("unavailable"):
        return escape(metric["unavailable"])
    return (
        f"{metric['count']} из {metric['base']}"
        if metric["base"]
        else escape(metric.get("unavailable") or "Нет наблюдений")
    )


def rates(rows):
    items = []
    for title, metric in rows:
        binding = (
            f'<progress max="1" value="{metric["share"]}" aria-hidden="true"></progress>'
            if metric["share"] is not None
            else ""
        )
        items.append(
            f"<li><div>{escape(title)}{binding}</div><div><strong>{share(metric)}</strong><small>{fraction(metric)}</small></div></li>"
        )
    return '<ul class="rates">' + "".join(items) + "</ul>"


def groups(data, section):
    title, labels = SECTIONS[section]
    rows = [(label, data["metrics"][section][k]) for k, label in labels.items()]
    return f"<section><h2>{title}</h2>{rates(rows)}</section>"


def segments(data, kind):
    heads = [
        "Культура" if kind == "by_crop" else "Источник",
        "Визиты",
        "Форма",
        "Календарь",
        "Запрос",
        "Результат",
        "Активация",
        "Успех запроса",
        "Просят модель",
        "Интерес после расчёта",
        "Интерес без модели",
    ]

    def name(k):
        if kind == "by_crop":
            return data["catalog"].get(k, "Не выбрали")
        return {"unattributed": "Без метки", "other": "Другой"}.get(k, k)

    return table(
        heads,
        (
            [
                name(k),
                r["visits"],
                r["landing_view"],
                r["calendar_view"],
                r["forecast_click"],
                r["forecast_view"],
                r["activation"],
                r["success"],
                r["forecast_requested"],
                r["interest"],
                r["calendar_interest"],
            ]
            for k, r in data[kind].items()
        ),
    )


def page(data):
    m = data["metrics"]
    counts = data["counts"]
    cutoff = datetime.fromisoformat(data["as_of"])
    end = cutoff.strftime("%d.%m.%Y в %H:%M")
    export = dict(data["filters"])
    # До начала выбранного периода срез пустой. Подстановка текущего времени
    # вместо верхней границы перевернула бы интервал и сломала обе ссылки.
    if "from_at" not in export or datetime.fromisoformat(export["from_at"]) < cutoff:
        export["to_at"] = data["as_of"]
    query = escape(urlencode(export))
    traffic = data["traffic"]
    labels = SELECTS["traffic_type"]
    versions = table(
        ["Режим", "Трафик", "Версия", "Визиты"],
        (
            [
                SELECTS["mode"][r["mode"]],
                labels[r["traffic_type"]],
                r["analytics_version"],
                r["visits"],
            ]
            for r in traffic
        ),
    )
    cards = [
        ("Открыли календарь", m["path"]["calendar"], "после формы"),
        ("Получили результат", m["path"]["activation"], "после формы"),
        ("Хотят попробовать", m["result"]["interest"], "видели вопрос после расчёта"),
    ]
    kpis = "".join(
        f"<article>{name}<b>{share(metric)}</b><small>{fraction(metric)} · {base}</small></article>"
        for name, metric, base in cards
    )
    events = table(
        ["Действие", "События", "Визиты"],
        (
            [label, data["stages"][key]["events"], data["stages"][key]["visits"]]
            for key, label in EVENTS.items()
        ),
    )
    gaps = table(
        ["Сигнал", "Визиты"], ([label, data["diagnostics"][key]] for key, label in QUALITY.items())
    )
    errors = rates((name, data["errors"][k]) for k, name in STAGE_NAMES.items())
    codes = table(
        ["Этап", "Код", "Визиты с ошибкой", "Связаны с началом"],
        (
            [STAGE_NAMES[r["stage"]], r["code"], r["visits"], report.percent(r)]
            for r in data["error_codes"]
        ),
    )
    products = table(
        ["Препарат", "Контекст", "Открыли после показа строки"],
        ([r["product_id"], SECTIONS[r["context"]][0], report.percent(r)] for r in data["products"]),
    )
    archive = "".join(
        f"<h3>{SELECTS['mode'][mode]}</h3><pre>{escape(report.render(row))}</pre>"
        for mode, row in data["legacy"].items()
        if row["visits"]
    )
    timing = data["timing"]

    def seconds(k):
        val = timing[k]
        return f"{val:g} с".replace(".", ",") if val is not None else "Нет данных"

    fixtures = counts["fixture_visits"]
    caption = "ОТЧЁТ КОМАНДЫ"
    if fixtures:
        caption = (
            "ТЕСТОВЫЕ ВИЗИТЫ V1–V6"
            if fixtures == counts["visits"]
            else "ВКЛЮЧЕНЫ ТЕСТОВЫЕ ВИЗИТЫ V1–V6"
        )
    warning = (
        f'<p class="fixture">Визитов из тестового набора — {fixtures}. '
        'Этот срез подходит только для проверки отчёта.</p>'
        if fixtures else ""
    )
    pilot = all(
        data["filters"][k] == v
        for k, v in (
            ("mode", "historical"),
            ("traffic_type", "external"),
            ("analytics_version", "2"),
        )
    )
    return f"""<!doctype html><html lang="ru"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Аналитика · Цифровая дача</title><style>{STYLE}</style></head>
<body><main id="top">
<header>
  <div class="brand"><svg aria-hidden="true" viewBox="0 0 32 32" width="32" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2">
  <path d="M6 27h20M16 27c0-8-4-12-8-12H4c0 5 4 9 10 8M16 27c0-10 3-15 7-17M17 18c-2-9 3-14 11-14 1 11-4 14-11 14Z"/></svg>Цифровая дача</div>
  <div class="links"><a href="{PAGE}" {'aria-current="page"' if pilot else ""}>Пилот</a><a href="{DIAGNOSTIC}" {'aria-current="page"' if not pilot else ""}>Все группы</a></div>
</header>
<div class="hero">
<small>{caption} &nbsp; / &nbsp; СРЕЗ НА {end} МСК</small>
<h1>Путь посетителей</h1>
{warning}
<p>Визитов по схеме v2 — <b>{counts["visits"]}</b>. Ещё открыто {counts["unfinished"]}. Сохранено расчётов — <b>{counts["forecasts"]}</b>.</p>
<div class="kpis">{kpis}</div>
</div>
<section class="controls">{form(data)}
<div class="actions"><a href="{ENDPOINT}?{query}&amp;format=csv" download>↓ CSV</a><a href="{ENDPOINT}?{query}&amp;format=json" download>↓ JSON</a></div></section>
<nav><a href="#funnel">Воронка</a><a href="#care">Материалы</a><a href="#interest">Интерес</a><a href="#segments">Разрезы</a><a href="#quality">Качество данных</a><a href="#events">События</a></nav>
<div class="pair" id="funnel">{groups(data, "path")}
<div class="stack"><section><h2>До первого результата</h2>
<div class="timing"><div><small>Медиана</small><b>{seconds("seconds_p50")}</b></div><div><small>90-й процентиль</small><b>{seconds("seconds_p90")}</b></div></div>
<p>Учтено {timing["included"]} визитов со связанной цепочкой от формы. Исключено из-за времени — {timing["excluded"]}.</p></section>
<section><h2>Состав выборки</h2>{versions}
<p>Визиты учитываются один раз на каждом шаге. Один человек может создать несколько визитов. Архив v1 показан отдельно.</p>
<p>Календарь с моделью открыли в {counts["with_model"]} визитах, без модели — в {counts["without_model"]}. Один визит может попасть в обе группы.</p></section></div></div>
<div class="pair" id="care">{groups(data, "historical")}{groups(data, "reference")}</div>
<section><h2>Препараты</h2>{products}<p>Доля открытий считается среди увидевших конкретную строку. Клик по инструкции не подтверждает покупку.</p></section>
<div class="pair" id="interest">{groups(data, "result")}{groups(data, "calendar_only")}</div>
<section><h2>Что сохранено</h2>
<p>Подтверждённых операций — {counts["answers"]}. Ответили в {counts["answered_visits"]} визитах, из них положительно — в {counts["positive_visits"]}. Учитываем последний выбор. При потере показа или клика ответ остаётся здесь и исключается из конверсии.</p></section>
<section id="segments"><h2>По культурам</h2>
<p>Активация считается от показа формы, успех запроса — от запуска расчёта. Интерес к сезону считаем среди увидевших вопрос.</p>
<p class="scroll-hint">Прокрутите таблицу вправо, чтобы увидеть доли. Названия останутся на месте.</p>
{segments(data, "by_crop")}
<p>Уход до выбора культуры учитывается отдельно. Визит с несколькими культурами встречается в нескольких строках.</p>
<h2>По источникам</h2>{segments(data, "by_source")}</section>
<div class="pair" id="quality"><section><h2>Качество данных</h2>{gaps}
<p>Это поводы для проверки. Например, запрос мог закончиться ошибкой, а выбор — восстановиться после обновления страницы.</p></section>
<section><h2>Ошибки по этапам</h2>{errors}{codes}</section></div>
<section id="events"><h2>События и визиты</h2>{events}</section>
<section><h2>Архив v1</h2>{archive or "<p>Нет данных по выбранным фильтрам</p>"}</section>
<footer><a href="#top">↑ К началу отчёта</a></footer>
</main></body></html>"""
