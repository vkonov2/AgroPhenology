"""Внутренний отчёт. Защита одинакова для страницы, JSON и CSV."""

import os
from datetime import datetime, timedelta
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
            if (
                not auth
                or not compare_digest(auth.password, secret)
                or auth.username != "team"
            ):
                return Response(
                    status_code=401,
                    headers={
                        **HEADERS,
                        "WWW-Authenticate": 'Basic realm="Digital Dacha"',
                    },
                )
            if len(request.query_params) != len(request.query_params.multi_items()):
                return JSONResponse(
                    {
                        "error": {
                            "code": "INVALID_QUERY",
                            "message": "Параметр передан дважды",
                        }
                    },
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
    daily: list[dict[str, str | int]]
    by_device: dict[str, dict[str, int | Rate]]
    by_version: dict[str, dict[str, int | Rate]]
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
    return JSONResponse(
        data, headers={"Content-Disposition": 'attachment; filename="dacha.json"'}
    )


@router.get(PAGE, response_class=HTMLResponse, include_in_schema=False)
def dashboard(query: Annotated[ReportQuery, Query()]):
    return HTMLResponse(
        page(
            report.snapshot(
                report.ReportFilters(**query.model_dump(exclude={"format"}))
            )
        )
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
PILOT = {"mode": "historical", "traffic_type": "external", "analytics_version": "2"}
ARCHIVE = {**report.ALL_GROUPS, "analytics_version": "1"}
DAILY = {
    "visits": "Визиты",
    "calendar_view": "Открыли календарь",
    "forecast_click": "Запросили расчёт",
    "forecast_view": "Увидели результат",
    "forecasts": "Расчёты",
    "answered_visits": "Ответили",
    "positive_visits": "Хотят попробовать",
    "interest_click": "Выбрали ответ",
    "error_view": "Увидели ошибку",
}
ICONS = {
    "sprout": "M4 20h16M12 20c0-6-3-10-9-10 0 5 3 7 8 7M12 20C12 11 15 6 22 5c0 6-3 9-9 9M12 9C10 8 9 6 10 3c3 0 5 2 5 5",
    "refresh": "M21 5v6h-6M3 19v-6h6M4 8a9 9 0 0 1 16-1l1 4M3 13l1 4a9 9 0 0 0 16-1",
    "logout": "M10 4H4v16h6M10 12h12m-5-5 5 5-5 5",
    "filter": "M3 6h12m4 0h2M3 12h4m4 0h10M3 18h10m4 0h4M15 4h4v4h-4zM7 10h4v4H7zM13 16h4v4h-4z",
    "save": "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
    "visits": "M16 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M5 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M17 3a4 4 0 0 1 0 8M18 14a5 5 0 0 1 4 5v2",
    "forecasts": "M3 19h18M5 15V9m7 6V3m7 12v-5",
    "forecast_view": "M2 12Q12 -4 22 12 12 28 2 12ZM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
    "positive_visits": "M12 20 4 12C-2 5 7 0 12 6 17 0 26 5 20 12Z",
}


def icon(key):
    return (
        '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
        f'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
        f'<path d="{ICONS[key]}"/></svg>'
    )


def link(filters, **change):
    fields = {k: v for k, v in {**filters, **change}.items() if v}
    return PAGE + ("?" + escape(urlencode(fields)) if fields else "")


def period(filters):
    today = datetime.now(report.MOSCOW).date()
    links = []
    for days, label in (
        (1, "Сегодня"),
        (7, "7 дней"),
        (30, "30 дней"),
        (None, "Всё время"),
    ):
        start = today - timedelta(days=days - 1) if days else None
        expected = (
            datetime.combine(start, datetime.min.time(), report.MOSCOW).isoformat()
            if start
            else None
        )
        active = not filters.get("to_at") and filters.get("from_at") == expected
        links.append(
            f'<a href="{link(filters, from_at=start, to_at=None)}"'
            f' aria-current="{str(active).lower()}">{label}</a>'
        )
    return (
        '<nav class="tabs periods" aria-label="Период по Москве">'
        + "".join(links)
        + "</nav>"
    )


def controls(data):
    fields = []
    active = []
    options = {
        **SELECTS,
        "crop_id": {"": "Все", "unknown": "Не выбрана", **data["catalog"]},
    }
    filters = data["filters"]
    for name, title in FIELDS.items():
        value = filters.get(name, "")
        if name in options:
            variants = options[name]
            choices = "".join(
                f'<option value="{escape(k)}" {"selected" if value == k else ""}>{escape(s)}</option>'
                for k, s in variants.items()
            )
            widget = f'<select name="{name}">{choices}</select>'
            shown = variants.get(value, value)
        elif name.endswith("_at"):
            local = (
                datetime.fromisoformat(value).replace(tzinfo=None) if value else None
            )
            shown = local.strftime("%d.%m.%Y %H:%M") if local else ""
            dt = local.isoformat() if local else ""
            widget = (
                f'<input type="datetime-local" step="any" name="{name}" value="{dt}">'
            )
        else:
            shown = value
            widget = (
                f'<input name="{name}" value="{escape(value)}" maxlength="64" '
                'pattern="[a-zA-Zа-яА-ЯёЁ0-9_][a-zA-Zа-яА-ЯёЁ0-9._+\\-]{0,63}" '
                'title="Буквы или цифры, без пробелов. После первого символа можно использовать точку, дефис или плюс" placeholder="Все">'
            )
        fields.append(f"<label>{title}{widget}</label>")
        if value and shown:
            active.append(f"<span>{title} · {escape(shown)}</span>")
    export = dict(filters)
    cutoff = datetime.fromisoformat(data["as_of"])
    # Для будущего периода срез пуст. Не переворачиваем его границы при экспорте.
    if "from_at" not in export or datetime.fromisoformat(export["from_at"]) < cutoff:
        export["to_at"] = data["as_of"]
    query = escape(urlencode(export))
    return f"""<div class="toolbar">{period(filters)}
<details class="filter"><summary>{icon("filter")}Фильтры</summary>
  <form method="get" action="{PAGE}"><div class="fields">{"".join(fields)}</div>
  <div class="actions"><button type="submit">Применить</button>
    <a href="{PAGE}">Сбросить к пилоту</a></div>
  </form></details>
<div class="actions downloads">
 <a href="{ENDPOINT}?{query}&amp;format=csv" download>{icon("save")}CSV</a>
 <a href="{ENDPOINT}?{query}&amp;format=json" download>{icon("save")}JSON</a>
</div></div><div class="chips">{"".join(active)}</div>"""


def table(heads, rows, *, links=None):
    """Первая колонка — текст. Не вставляем в документ разметку из базы."""
    notes = {}

    def cell(value):
        if not isinstance(value, dict):
            return f"<td>{escape(str(value))}</td>"
        reason = value.get("unavailable")
        if reason:
            number = notes.setdefault(reason, len(notes) + 1)
            return (
                f'<td class="metric" title="{escape(reason)}">'
                f"Недоступно<sup>{number}</sup></td>"
            )
        if not value["base"]:
            return '<td class="metric">Нет данных</td>'
        return (
            f'<td class="metric" data-number="{value["share"]}"><strong>{share(value)}</strong>'
            f"<small>{fraction(value)}</small></td>"
        )

    def heading(name):
        label = escape(str(name))
        if links and name in links:
            return f'<a href="{links[name]}">{label}</a>'
        return label

    headers = "".join(f'<th scope="col">{escape(h)}</th>' for h in heads)
    body = "".join(
        f'<tr><th scope="row">{heading(name)}</th>'
        + "".join(cell(v) for v in values)
        + "</tr>"
        for name, *values in rows
    )
    if not body:
        return '<p class="empty">Нет данных по выбранным фильтрам</p>'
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
    return (
        f"{metric['share']:.1%}".replace(".", ",") if metric["base"] else "Нет данных"
    )


def fraction(metric):
    return escape(
        metric.get("unavailable")
        or (
            f"{metric['count']} из {metric['base']}"
            if metric["base"]
            else "Нет наблюдений"
        )
    )


def rates(rows):
    items = []
    for title, metric in rows:
        binding = (
            f'<progress max="1" value="{metric["share"]}" aria-hidden="true"></progress>'
            if metric["share"] is not None
            else ""
        )
        detail = (
            f"<small>{fraction(metric)}</small>"
            if metric.get("unavailable") or metric["base"]
            else ""
        )
        items.append(
            f"<li><div>{escape(title)}{binding}</div><div><strong>{share(metric)}</strong>{detail}</div></li>"
        )
    return '<ul class="rates">' + "".join(items) + "</ul>"


def group(data, name):
    title, labels = SECTIONS[name]
    rows = [(label, data["metrics"][name][k]) for k, label in labels.items()]
    return f"<section><h2>{title}</h2>{rates(rows)}</section>"


def segments(data, kind):
    title, param, names = {
        "by_crop": (
            "Культура",
            "crop_id",
            {"unknown": "Не выбрали", **data["catalog"]},
        ),
        "by_source": (
            "Источник",
            "utm_source",
            {"unattributed": "Без метки", "other": "Другой"},
        ),
        "by_device": ("Устройство", "device", SELECTS["device"]),
        "by_version": ("Версия сайта", "app_version", {}),
    }[kind]
    heads = [
        title,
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
    rows = []
    links = {}
    for key, r in sorted(data[kind].items(), key=lambda item: -item[1]["visits"]):
        label = names.get(key, key)
        links[label] = link(data["filters"], **{param: key})
        rows.append(
            [
                label,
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
        )
    return table(heads, rows, links=links)


def chart(data, ref, daily, totals):
    """Все значения и точные дни доступны без скриптов для сверки с выгрузкой."""
    labels = {
        "visits": f"Ещё открыто · {totals['unfinished']}"
        if ref == "v2"
        else "Архив v1",
        "forecast_view": f"Запросили · {totals['forecast_click']}",
        "forecasts": "Включая повторные",
        "positive_visits": f"Ответили · {totals['answered_visits']}",
    }
    cards = "".join(
        f'<div class="stat" data-key="{key}"><span>{icon(key)}{DAILY[key]}</span>'
        f"<b>{totals[key]}</b><small>{caption}</small></div>"
        for key, caption in labels.items()
    )
    if not daily:
        return f'<div class="stats">{cards}</div>'
    options = "".join(
        f'<option value="{k}">{name}</option>' for k, name in DAILY.items()
    )
    dates = table(
        ["Дата", *DAILY.values()],
        ([row["date"], *(row[k] for k in DAILY)] for row in daily),
    )
    start = data["filters"].get("from_at", daily[0]["date"])[:10]
    end = datetime.fromisoformat(data["as_of"]) - timedelta(microseconds=1)
    # Не рисуем пустые годы между последним днём архива и сегодняшним днём.
    last = end.date().isoformat() if "from_at" in data["filters"] else daily[-1]["date"]
    return f"""<div class="stats">{cards}</div>
<section class="trend" data-start="{start}" data-end="{last}" data-cutoff-day="{end.date().isoformat()}">
 <div class="trend-head"><h2>Динамика</h2>
  <select aria-label="Показатель динамики" hidden>{options}</select>
 </div>
 <div class="plot" hidden></div>
 <p>Даты начала визитов по Москве. Каждый расчёт учитывается отдельно. Другие показатели считаются один раз за визит.</p>
 <details><summary>По дням с визитами</summary>{dates}</details>
</section>"""


def panel_links(anchor, name, parts):
    links = "".join(f'<a href="#{anchor}-{k}">{title}</a>' for k, title in parts)
    return f'<nav aria-label="Разделы · {name}" class="jump">{links}</nav>'


def overview(data, ref, daily, totals, quick):
    summary = chart(data, ref, daily, totals)
    return f"""<div class="overview"><div>{summary}</div>
    <div class="stack">{quick}</div></div>"""


def archive(data, mode, ref):
    row = data["legacy"][mode]
    if not row["visits"]:
        text = (
            "Поля «Погодная модель» и «Контекст» появились позже. Снимите эти фильтры для просмотра архива."
            if data["filters"].get("context") or data["filters"].get("has_forecast")
            else "За выбранный период с такими фильтрами архивных визитов нет."
        )
        return f'<section><h2>Архив v1</h2><p>{text}</p><a href="{link(ARCHIVE)}">Весь архив</a></section>'
    totals = {
        "visits": row["visits"],
        "forecast_view": row["stages"]["forecast_view"],
        "forecasts": row["forecasts"],
        "positive_visits": row["positive_interests"],
        "forecast_click": row["stages"]["forecast_click"],
        "answered_visits": row["interests"],
    }
    quick = f"""<section><h2>Доля визитов</h2>
      {rates((label, row["ratios"][k]) for k, label in report.RATIOS.items())}
      <p>В архиве учитывается наличие двух действий в визите. Их порядок и связь между попытками не проверялись.</p>
    </section>
    <section><h2>Ответы о сезоне</h2>
    {answer_summary(row["interests"], row["positive_interests"])}
    </section>"""
    events = table(
        ["Действие", "Визиты"],
        ([label, row["stages"][key]] for key, label in report.STAGES.items()),
    )
    titles = {"unknown": "Не выбрали", **data["catalog"]}
    links = {}
    rows = []
    for key, d in sorted(row["by_crop"].items(), key=lambda item: -item[1]["visits"]):
        label = titles.get(key, key)
        links[label] = link(
            data["filters"], crop_id=key, mode=mode, analytics_version="1"
        )
        rows.append([label, *(d[k] for k in DAILY)])
    crops = table(["Культура", *DAILY.values()], rows, links=links)
    jumps = panel_links(
        ref,
        "архив " + SELECTS["mode"][mode],
        [("crops", "Культуры"), ("events", "События"), ("quality", "Качество данных")],
    )
    diagnostics = row["diagnostics"]
    return f"""{jumps}{overview(data, ref, row["daily"], totals, quick)}
    <section id="{ref}-crops"><h2>По культурам</h2>
    <p>В расчётах встречается культур — {
        row["distinct_crops"]
    }. Визитов с расчётом двух и более культур — {row["multi_crop_visits"]}.</p>
    <p>Учитываем визиты с действием или расчётом для культуры. Один визит может попасть в несколько строк. Нажмите на название, чтобы отфильтровать отчёт.</p>
    {crops}</section>
    <div class="pair">
      <section id="{ref}-events"><h2>Действия в архиве</h2>{events}</section>
      <section id="{ref}-quality"><h2>Качество данных</h2>
      {
        table(
            ["Пропуск в журнале", "Визиты"],
            [
                [
                    "Показ результата без открытия календаря",
                    diagnostics["result_without_calendar"],
                ],
                ["Ответ без показа результата", diagnostics["answer_without_result"]],
            ],
        )
    }
      <p>В архиве не разделялись входы команды и посетителей. Часть действий могла не попасть в журнал. Один человек мог зайти несколько раз.</p>
      <p>Для каждого визита доступен последний ответ. Если его меняли после границы среза, предыдущее значение неизвестно.</p>
      </section>
    </div>"""


def answer_summary(count, positive):
    return f"""<dl class="answers"><div><dt>Ответили</dt><dd>{count}</dd></div>
    <div><dt>Хочу попробовать</dt><dd>{positive}</dd></div>
    <div><dt>Пока нет</dt><dd>{count - positive}</dd></div></dl>
    <p>Учитывается последний сохранённый ответ в каждом визите.</p>"""


def current(data):
    m = data["metrics"]
    counts = data["counts"]
    totals = {
        **counts,
        "forecast_view": data["stages"]["forecast_view"]["visits"],
        "forecast_click": data["stages"]["forecast_click"]["visits"],
    }
    quick = f"""<section><h2>Главные показатели</h2>
    {
        rates(
            [
                ("Открыли календарь после формы", m["path"]["calendar"]),
                ("Увидели результат после формы", m["path"]["activation"]),
                (
                    "Хотят попробовать среди увидевших вопрос после расчёта",
                    m["result"]["interest"],
                ),
            ]
        )
    }</section>
    <section><h2>Ответы о сезоне</h2>
    {answer_summary(counts["answered_visits"], counts["positive_visits"])}
    <p>Операций сохранения с учётом изменений — {counts["answers"]}.</p></section>"""
    events = table(
        ["Действие", "События", "Визиты"],
        (
            [label, data["stages"][key]["events"], data["stages"][key]["visits"]]
            for key, label in EVENTS.items()
        ),
    )
    gaps = table(
        ["Сигнал", "Визиты"],
        ([label, data["diagnostics"][key]] for key, label in QUALITY.items()),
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
        (
            [r["product_id"], SECTIONS[r["context"]][0], report.percent(r)]
            for r in data["products"]
        ),
    )
    timing = data["timing"]

    def seconds(k):
        val = timing[k]
        return f"{val:g} с".replace(".", ",") if val is not None else "Нет данных"

    fixtures = counts["fixture_visits"]
    warning = ""
    if fixtures:
        caption = (
            "ТЕСТОВЫЕ ВИЗИТЫ V1–V6"
            if fixtures == counts["visits"]
            else "ВКЛЮЧЕНЫ ТЕСТОВЫЕ ВИЗИТЫ V1–V6"
        )
        warning = f'<p class="notice">{caption} · {fixtures}. Срез предназначен для проверки отчёта.</p>'
    elif not counts["visits"]:
        warning = f"""<p class="notice">В этом срезе ещё нет новых визитов.
        <a href="{link(ARCHIVE)}">Открыть архив прежней версии</a></p>"""
    elif any(
        data["filters"][k] != v for k, v in PILOT.items() if k != "analytics_version"
    ):
        warning = '<p class="notice">Выборка за пределами пилота. Проверьте состав трафика перед оценкой спроса.</p>'
    jumps = panel_links(
        "v2",
        "новые визиты",
        [
            ("path", "Воронка"),
            ("segments", "Культуры и каналы"),
            ("interest", "Интерес"),
            ("care", "Материалы"),
            ("quality", "Ошибки"),
            ("events", "Все события"),
        ],
    )
    return f"""{jumps}{warning}
    {overview(data, "v2", data["daily"], totals, quick)}
    <div class="pair" id="v2-path">{group(data, "path")}
    <div class="stack"><section><h2>До первого результата</h2>
    <div class="timing"><div><small>Медиана</small><b>{seconds("seconds_p50")}</b></div><div><small>90-й процентиль</small><b>{seconds("seconds_p90")}</b></div></div>
    <p>От формы до расчёта прослеживается путь для {timing["included"]} визитов. Исключено из-за времени — {timing["excluded"]}.</p></section>
    <section><h2>Доступность расчёта</h2>
    <p>Календарь с расчётом открыли в {counts["with_model"]} визитах, без расчёта — в {counts["without_model"]}. Один визит может попасть в обе группы.</p>
    <p>Учитываем один успешный путь на визит. Действия должны следовать друг за другом в одной вкладке и относиться к выбранному календарю.</p>
    <p>Ещё не завершено визитов — {counts["unfinished"]}. Их показатели могут измениться.</p></section></div></div>
    <section id="v2-segments"><h2>По культурам</h2>
    <p>Активация считается от показа формы, успех запроса — от запуска расчёта. Интерес к сезону считаем среди увидевших вопрос. Ссылки в первой колонке уточняют выборку.</p>
    {segments(data, "by_crop")}
    <p>Уход до выбора культуры учитывается отдельно. Визит с несколькими культурами встречается в нескольких строках.</p>
    <h2>По источникам</h2>{segments(data, "by_source")}
    <h2>По устройствам</h2>{segments(data, "by_device")}
    <h2>По версиям сайта</h2>{segments(data, "by_version")}</section>
    <div class="pair" id="v2-interest">{group(data, "result")}{group(data, "calendar_only")}</div>
    <p class="explanation">Если журнал потерял показ или клик, сохранённый ответ остаётся в итогах и исключается из конверсии.</p>
    <div class="pair" id="v2-care">{group(data, "historical")}{group(data, "reference")}</div>
    <section><h2>Препараты</h2>{products}<p>Доля открытий считается среди увидевших конкретную строку. Клик по инструкции не подтверждает покупку.</p></section>
    <div class="pair" id="v2-quality"><section><h2>Качество данных</h2>{gaps}
    <p>Это поводы для проверки. Например, запрос мог закончиться ошибкой, а выбор — восстановиться после обновления страницы.</p></section>
    <section><h2>Ошибки по этапам</h2>{errors}{codes}</section></div>
    <section id="v2-events"><h2>События и визиты</h2>{events}</section>"""


def page(data):
    standalone = os.getenv("DACHA_ANALYTICS_STANDALONE") == "1"
    script = '<script src="/dashboard.js" defer></script>' if standalone else ""
    logout = (
        f'<form action="/logout" method="post"><button type="submit">{icon("logout")}Выйти</button></form>'
        if standalone
        else ""
    )
    filters = data["filters"]
    version = filters["analytics_version"]
    end = datetime.fromisoformat(data["as_of"]).strftime("%d.%m.%Y в %H:%M")
    choices = []
    for title, selection in (
        ("Пилот", PILOT),
        ("Архив", ARCHIVE),
        ("Все группы", report.ALL_GROUPS),
    ):
        selected = all(filters[k] == v for k, v in selection.items())
        choices.append(
            f'<a href="{link(selection)}" aria-current="{"page" if selected else "false"}">{title}</a>'
        )
    panels = []
    if version != "1":
        panels.append(("v2", "Новые визиты", data["counts"]["visits"], current(data)))
    if version != "2":
        for mode, name in (
            ("historical", "Архив · по погоде"),
            ("demo", "Архив · демо"),
        ):
            n = data["legacy"][mode]["visits"]
            if filters["mode"] in ("all", mode):
                panels.append((mode, name, n, archive(data, mode, mode)))

    tabs = "".join(
        f'<a href="#{ref}">{label}<b>{n}</b></a>' for ref, label, n, _ in panels
    )
    contents = "".join(
        f'<div id="{ref}" class="panel"><h2 class="panel-label">{label} · {n}</h2>{body}</div>'
        for ref, label, n, body in panels
    )
    traffic = table(
        ["Режим", "Трафик", "Схема", "Визиты"],
        (
            [
                SELECTS["mode"][r["mode"]],
                SELECTS["traffic_type"][r["traffic_type"]],
                "v" + str(r["analytics_version"]),
                r["visits"],
            ]
            for r in data["traffic"]
        ),
    )
    return f"""<!doctype html><html lang="ru"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Аналитика · Цифровая дача</title><link rel="icon" href="data:,"><style>{STYLE}</style>{script}</head>
<body><header><div class="wrap">
 <div class="brand"><span>{icon("sprout")}</span>Цифровая дача</div>
 <nav class="tabs" aria-label="Выборка">{"".join(choices)}</nav>
 <div class="actions"><a href="{link(filters)}" aria-label="Обновить отчёт" title="Обновить отчёт">{icon("refresh")}</a>{logout}</div>
</div></header>
<main id="top" class="wrap">
 <div class="headline"><h1>Аналитика визитов</h1>
 <small>Срез на {end} МСК</small></div>
 {controls(data)}
 <nav class="panels" aria-label="Версии журнала">{tabs}</nav>
 {contents}
 <section id="traffic"><h2>Состав выборки</h2>{traffic}
 <p>Один человек может создать несколько визитов. Версии журнала показаны по отдельности. Выгрузки включают все группы, подходящие под фильтры.</p></section>
 <footer><a href="#top">↑ К началу отчёта</a></footer>
</main></body></html>"""
