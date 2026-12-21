"""Метрики пилота. Только в пределах одного визита и одного связанного пути."""

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from math import floor

EVENTS = {
    "landing_view": "Форма на экране",
    "crop_selector_open": "Открыли выбор культуры",
    "crop_search_empty": "Поиск без результатов",
    "crop_selected": "Выбрали культуру",
    "location_selector_open": "Открыли выбор места",
    "map_open": "Открыли карту",
    "map_cancel": "Отменили выбор на карте",
    "location_selected": "Подтвердили район",
    "calendar_click": "Запросили календарь",
    "calendar_view": "Открыли календарь",
    "crop_change": "Сменили культуру",
    "location_change": "Сменили район",
    "forecast_available_view": "Увидели кнопку расчёта",
    "forecast_unavailable_view": "Увидели пояснение об отсутствии расчёта",
    "forecast_request_interest": "Попросили добавить расчёт",
    "forecast_click": "Запросили расчёт",
    "forecast_view": "Увидели результат",
    "week_open": "Открыли неделю",
    "care_open": "Открыли уход",
    "issue_open": "Открыли проблему",
    "disease_open": "Открыли болезнь",
    "advice_available_view": "Увидели кнопку профилактики",
    "advice_click": "Запросили совет",
    "advice_open": "Прочитали совет",
    "product_list_view": "Увидели список препаратов",
    "product_item_view": "Увидели строку препарата",
    "product_open": "Открыли препарат",
    "instruction_click": "Перешли к инструкции",
    "interest_view": "Увидели вопрос",
    "interest_click": "Выбрали ответ",
    "interest_saved": "Подтверждения сервера в журнале",
    "error_view": "Увидели ошибку",
}

QUALITY = {
    "no_form": "Визит без показа формы",
    "calendar_without_choice": "Календарь без выбора культуры или места",
    "request_without_view": "Запрос расчёта без показа результата",
    "snapshot_without_view": "Снимок без показа результата",
    "answer_without_click": "Сохранение без связанного клика",
    "answer_without_view": "Сохранение без показа вопроса",
    "click_without_answer": "Клик без подтверждения ответа",
    "location_change_missing": "Другой район в той же вкладке без отметки смены",
    "broken_link": "Нарушена связь или последовательность действий",
    "delivery_pending": "Ожидает доставки подтверждение ответа",
    "missing_sequence": "Повтор или пропуск номера действия во вкладке",
}

PATHS = {
    "calendar": "Открыли календарь после формы",
    "forecast_availability": "Увидели кнопку среди открывших календарь с расчётом",
    "forecast_demand": "Запросили расчёт среди увидевших кнопку",
    "forecast_success": "Увидели результат своего запроса",
    "calendar_result": "Увидели результат среди открывших календарь с расчётом",
    "activation": "Увидели результат после формы",
    "calendar_only": "Открыли календарь без модели после формы",
    "forecast_requested": "Попросили добавить расчёт среди увидевших пояснение",
    "multi_forecast": "Рассчитали ≥2 культур среди увидевших результат",
    "multi_calendar": "Открыли календари ≥2 культур среди открывших календарь",
}
MATERIALS = {
    "issues": "Открыли описание проблемы",
    "advice_reach": "Увидели кнопку профилактики",
    "advice_demand": "Запросили совет среди увидевших кнопку",
    "advice_open": "Прочитали совет среди увидевших кнопку",
    "products": "Открыли препарат среди увидевших список",
    "instructions": "Перешли к инструкции среди открывших препарат",
}
ANSWERS = {
    "reach": "Увидели вопрос",
    "response": "Сохранили ответ среди увидевших вопрос",
    "interest": "Выбрали «Хочу попробовать» среди увидевших вопрос",
    "among_answers": "Выбрали «Хочу попробовать» среди ответивших",
    "overall": "Выбрали «Хочу попробовать» среди всей группы",
}
SECTIONS = {
    "path": ("Путь от формы", PATHS),
    "historical": ("После расчёта", MATERIALS),
    "reference": ("Из справочного календаря", MATERIALS),
    "result": ("Вопрос после результата", ANSWERS),
    "calendar_only": ("Вопрос после календаря без модели", ANSWERS),
}
STARTS = {
    "form": ("landing_view",),
    "map": ("map_open",),
    "calendar": ("calendar_click",),
    "forecast": ("forecast_click",),
    "material": ("advice_click", "disease_open", "issue_open", "week_open", "calendar_view"),
    "interest": ("interest_click",),
}
STAGE_NAMES = {
    "form": "Форма",
    "map": "Карта",
    "calendar": "Календарь",
    "forecast": "Расчёт",
    "material": "Материалы",
    "interest": "Ответ",
}


@dataclass
class Gaps:
    choices: set = field(default_factory=set)
    locations: set = field(default_factory=set)
    sequence: set = field(default_factory=set)


@dataclass
class Visit:
    meta: dict
    events: list[dict] = field(default_factory=list)
    calendars: dict = field(default_factory=dict)
    forecasts: dict = field(default_factory=dict)
    answers: list[dict] = field(default_factory=list)
    before_filter: Gaps | None = None

    def gaps(self):
        """На редактировании повторный выбор неизменного поля не нужен.

        Сравнение делаем до фильтрации, чтобы не потерять предыдущий календарь
        другой культуры и не принять отфильтрованные шаги за разрыв в журнале.
        """
        if self.before_filter is not None:
            return self.before_filter
        gaps = Gaps()
        chosen_crops, chosen_places = set(), set()
        previous, last_seq = {}, {}
        actions = [
            row for row in self.events
            if row["analytics_version"] == 2 and row["name"] != "interest_saved"
        ]
        changes = {key(e, CAL) for e in actions if e["name"] == "location_change"}
        for row in sorted(actions, key=lambda e: e["seq"]):
            tab, seq = row["tab_id"], row["seq"]
            if tab in last_seq and seq != last_seq[tab] + 1:
                # Пропуск относим к следующей известной записи, не угадывая,
                # что произошло до первого и после последнего действия вкладки.
                gaps.sequence.add((tab, seq))
            last_seq[tab] = seq
            flow = key(row, FLOW)
            if row["name"] == "crop_selected":
                chosen_crops.add((flow, row["crop_id"]))
            elif row["name"] == "location_selected":
                chosen_places.add(flow)
            elif row["name"] == "calendar_view":
                cid = row["calendar_id"]
                cell = self.calendars.get(cid, {}).get("cell_id")
                crop = self.crop(row)
                old_crop, old_cell = previous.get(tab, (None, None))
                if (
                    not crop or not cell
                    or (crop != old_crop and (flow, crop) not in chosen_crops)
                    or (cell != old_cell and flow not in chosen_places)
                ):
                    gaps.choices.add(cid)
                if old_cell and cell and cell != old_cell and key(row, CAL) not in changes:
                    gaps.locations.add(cid)
                previous[tab] = crop, cell
        return gaps

    def crop(self, row):
        return (
            row.get("crop_id")
            or self.calendars.get(row.get("calendar_id"), {}).get("crop_id")
            or self.forecasts.get(row.get("forecast_id"), {}).get("crop_id")
        )

    def crops(self):
        return {
            self.crop(row)
            for row in [*self.events, *self.calendars.values(), *self.forecasts.values()]
        } - {None} or {"unknown"}

    def subset(self, crop=None, model=None, context=None):
        """Сохраняем только связанные попытки. Последний ответ определён до фильтрации."""
        if not (crop or model is not None or context):
            return self

        def match(row):
            return crop is None or (self.crop(row) or "unknown") == crop

        if crop and crop not in self.crops():
            return None
        calendars = {
            cid: c
            for cid, c in self.calendars.items()
            if match(c) and (model is None or c["forecast_available"] == model)
        }
        if model is not None and not calendars:
            return None

        def context_matches(row):
            # Срез не превращает отсутствующие шаги другой ветки в отказы.
            return not context or row.get("context", row.get("answer_context", context)) == context

        def keep(row):
            cid = row.get("calendar_id")
            if cid:
                return cid in calendars and context_matches(row)
            return model is None and match(row) and context_matches(row)

        # До выдачи calendar_id используем только явные ключи попыток.
        flows = {key(e, FLOW) for e in self.events if e.get("flow_id") and self.crop(e) and keep(e)}
        # Форму показываем один раз за визит. После редактирования выбранной
        # пары она остаётся началом пути, только если отправка была в той же
        # вкладке. Остальные ранние действия между попытками не переносим.
        form_tabs = {
            form["tab_id"]
            for form, _ in linked(
                (e for e in self.events if e["name"] == "landing_view"),
                (
                    e
                    for e in self.events
                    if e["name"] == "calendar_click" and key(e, FLOW) in flows and match(e)
                ),
                TAB,
            )
        }

        def match_early(e):
            return not self.crop(e) or match(e)

        events = [
            e
            for e in self.events
            if keep(e)
            or (key(e, FLOW) in flows and not e.get("calendar_id") and match_early(e))
            or (e["name"] == "landing_view" and e["tab_id"] in form_tabs)
        ]
        snaps = {k: v for k, v in self.forecasts.items() if keep(v)}
        answers = [a for a in self.answers if keep(a)]
        return Visit(self.meta, events, calendars, snaps, answers, self.gaps())


# Для цепочки до календаря обязателен ключ попытки, затем добавляется календарь.
TAB = ("tab_id",)
FLOW = (*TAB, "flow_id")
CAL = (*FLOW, "calendar_id")
RESULT = (*CAL, "forecast_id")
REQUEST = (*CAL, "request_id")
PERIOD = (*RESULT, "context", "issue_id", "week_start")
ARTICLE = (*PERIOD, "advice_id")
PRODUCT = (*ARTICLE, "product_id")
QUESTION = (*RESULT, "answer_context")


def key(row, fields):
    return tuple(row.get(k) for k in fields)


def linked(starts, targets, fields=CAL):
    """Первое исходное действие должно предшествовать цели в той же вкладке."""
    first = {}
    for start in starts:
        k = key(start, fields)
        if all(k[:2]) and (k not in first or start["seq"] < first[k]["seq"]):
            first[k] = start
    for target in targets:
        start = first.get(key(target, fields))
        if start and start["seq"] < target["seq"]:
            yield start, target


def following(starts, targets, fields=CAL):
    return [b for _, b in linked(starts, targets, fields)]


def ratio(n, d, reason=None):
    return {
        "count": n,
        "base": d,
        "share": n / d if d else None,
        "unavailable": reason if not d else None,
    }


def percentile(sorted_values, q):
    if not sorted_values:
        return None
    position = (len(sorted_values) - 1) * q
    i = floor(position)
    left, right = sorted_values[i], sorted_values[min(i + 1, len(sorted_values) - 1)]
    return round(left + (right - left) * (position - i), 3)


class Totals:
    """Каждый вызов add увеличивает каждый числитель и знаменатель не более чем на один."""

    def __init__(self):
        self.counts = Counter()
        self.stages = Counter()
        self.events = Counter()
        self.quality = Counter()
        self.bases = Counter()
        self.hits = Counter()
        self.seconds = []
        self.products = set()
        self.errors = set()

    def mark(self, metric, base, hit):
        if base:
            self.bases[metric] += 1
            if hit:
                self.hits[metric] += 1

    def add(self, visit, end):
        self.counts["visits"] += 1
        self.counts["fixture_visits"] += visit.meta.get("app_version") == "fixture"
        self.counts["unfinished"] += visit.meta["expires_at"] > end
        self.counts["forecasts"] += len(visit.forecasts)
        self.counts["answers"] += len(visit.answers)
        latest = next((a for a in visit.answers if a.get("latest")), None)
        if latest:
            self.counts["answered_visits"] += 1
            self.counts["positive_visits"] += latest["choice"] == "interested"
        flags = set()
        ev = defaultdict(list)
        gaps = visit.gaps()
        for event in visit.events:
            if event["analytics_version"] != 2:
                continue
            name = event["name"]
            ev[name].append(event)
            if name != "interest_saved" and (event["tab_id"], event["seq"]) in gaps.sequence:
                flags.add("missing_sequence")
        self.stages.update(ev.keys())
        self.events.update({name: len(rows) for name, rows in ev.items()})

        forms = ev["landing_view"]
        if not forms:
            flags.add("no_form")
        calendars = ev["calendar_view"]
        supported = [e for e in calendars if e.get("forecast_available") is True]
        unsupported = [e for e in calendars if e.get("forecast_available") is False]
        self.counts["with_model"] += bool(supported)
        self.counts["without_model"] += bool(unsupported)
        visible_ids = {e["calendar_id"] for e in calendars}
        if not gaps.choices.isdisjoint(visible_ids):
            flags.add("calendar_without_choice")
        if not gaps.locations.isdisjoint(visible_ids):
            flags.add("location_change_missing")
        available, clicks, results = (
            ev["forecast_available_view"],
            ev["forecast_click"],
            ev["forecast_view"],
        )
        snaps = visit.forecasts
        verified = []
        for result in results:
            snap = snaps.get(result["forecast_id"])
            if snap and key(result, ("calendar_id", "request_id")) == key(
                snap, ("calendar_id", "request_id")
            ):
                verified.append(result)
            else:
                flags.add("broken_link")
        if set(snaps) - {r["forecast_id"] for r in results}:
            flags.add("snapshot_without_view")
        shown = following(clicks, verified, REQUEST)
        if {key(r, REQUEST) for r in clicks} - {key(r, REQUEST) for r in shown}:
            flags.add("request_without_view")
        if len(shown) < len(results) or len(following(supported, verified)) < len(results):
            flags.add("broken_link")
        # landing_view уникален за визит, flow_id у каждой правки новый.
        # Для перехода между попытками нужен явный calendar_click после формы
        # в той же вкладке и показ именно этой культуры в том же flow_id.
        submitted = following(forms, ev["calendar_click"], TAB)
        starts = following(forms, calendars, FLOW) + following(
            submitted, calendars, (*FLOW, "crop_id")
        )
        opened = {key(c, CAL) for c in starts}
        self.mark("calendar", forms, opened)
        self.mark("forecast_availability", supported, following(supported, available))
        self.mark("forecast_demand", available, following(available, clicks))
        self.mark("forecast_success", clicks, shown)
        self.mark("calendar_result", supported, following(supported, verified))
        # От показа календаря до результата попытка уже не может меняться.
        form_calendars = [c for c in supported if key(c, CAL) in opened]
        triggered = following(form_calendars, clicks)
        pairs = list(linked(forms, following(triggered, verified, REQUEST), TAB))
        self.mark("activation", forms, pairs)
        if pairs:
            start, result = min(pairs, key=lambda pair: pair[1]["seq"])
            elapsed = (result["occurred_at"] - start["occurred_at"]).total_seconds()
            if (
                0
                <= elapsed
                <= (visit.meta["expires_at"] - visit.meta["created_at"]).total_seconds()
            ):
                self.seconds.append(elapsed)
            else:
                self.counts["time_excluded"] += 1
                flags.add("broken_link")
        self.mark("calendar_only", forms, any(key(c, CAL) in opened for c in unsupported))
        unavailable = ev["forecast_unavailable_view"]
        self.mark(
            "forecast_requested",
            unavailable,
            following(unavailable, ev["forecast_request_interest"]),
        )
        self.mark("multi_forecast", results, len({f["crop_id"] for f in snaps.values()}) >= 2)
        self.mark(
            "multi_calendar", calendars, len({visit.crop(c) for c in calendars} - {None}) >= 2
        )
        for name, roots, fields in (("historical", results, RESULT), ("reference", calendars, CAL)):
            self.materials(name, roots, fields, ev)
        self.interest(visit, ev, latest, unsupported, flags)
        self.failures(ev)
        self.quality.update(flags)

    def materials(self, context, roots, fields, ev):
        def rows(name):
            return [e for e in ev[name] if e.get("context") == context]

        def mark(metric, base, hit):
            self.mark((context, metric), base, hit)

        issues = rows("issue_open") + rows("disease_open")
        mark("issues", roots, following(roots, issues, fields))
        buttons = rows("advice_available_view")
        mark("advice_reach", roots, following(roots, buttons, fields))
        mark("advice_demand", buttons, following(buttons, rows("advice_click"), PERIOD))
        mark("advice_open", buttons, following(buttons, rows("advice_open"), PERIOD))
        lists, cards = rows("product_list_view"), rows("product_open")
        mark("products", lists, following(lists, cards, ARTICLE))
        mark("instructions", cards, following(cards, rows("instruction_click"), PRODUCT))
        viewed = rows("product_item_view")
        opened = {e["product_id"] for e in following(viewed, cards, PRODUCT)}
        for pid in {e["product_id"] for e in viewed + cards}:
            self.products.add((context, pid))
            self.mark(
                ("product", context, pid),
                any(e["product_id"] == pid for e in viewed),
                pid in opened,
            )

    def interest(self, visit, ev, latest, unsupported, flags):
        clicks = {e.get("answer_request_id"): e for e in ev["interest_click"]}
        confirmations = {a["answer_request_id"] for a in visit.answers}
        if set(clicks) - confirmations:
            flags.add("click_without_answer")
        linked_latest = False
        for answer in visit.answers:
            if answer["answer_context"] == "legacy":
                continue
            if not answer.get("delivered_at"):
                flags.add("delivery_pending")
            click = clicks.get(answer["answer_request_id"])
            if not click or key(answer, QUESTION[2:]) != key(click, QUESTION[2:]):
                flags.add("answer_without_click")
                if not any(
                    key(e, QUESTION[2:]) == key(answer, QUESTION[2:]) for e in ev["interest_view"]
                ):
                    flags.add("answer_without_view")
            elif not following(ev["interest_view"], [click], QUESTION):
                flags.add("answer_without_view")
            elif answer is latest:
                linked_latest = True
        for ctx, roots in (("result", ev["forecast_view"]), ("calendar_only", unsupported)):
            views = [e for e in ev["interest_view"] if e.get("answer_context") == ctx]
            reached = following(roots, views, RESULT)
            replied = linked_latest and latest["answer_context"] == ctx
            positive = replied and latest["choice"] == "interested"
            self.mark((ctx, "reach"), roots, reached)
            self.mark((ctx, "response"), views, replied)
            self.mark((ctx, "interest"), views, positive)
            self.mark((ctx, "among_answers"), replied, positive)
            self.mark(
                (ctx, "overall"),
                roots,
                positive and following(reached, [clicks[latest["answer_request_id"]]], QUESTION),
            )

    def failures(self, ev):
        for stage, names in STARTS.items():
            starts = [e for name in names for e in ev[name]]
            errors = [e for e in ev["error_view"] if e["stage"] == stage]

            def matched(error, starts=starts):
                return any(
                    start["seq"] < error["seq"]
                    and key(start, FLOW) == key(error, FLOW)
                    and all(
                        not error.get(k) or start.get(k) == error[k]
                        for k in ("calendar_id", "request_id", "forecast_id", "answer_request_id")
                    )
                    for start in starts
                )

            codes = {e["error_code"] for e in errors if matched(e)}
            self.mark(("error", stage), starts, codes)
            for code in {e["error_code"] for e in errors}:
                self.errors.add((stage, code))
                self.hits[("error", stage, code)] += code in codes
                self.counts[(stage, code)] += 1

    def rate(self, key, reason=None):
        return ratio(self.hits[key], self.bases[key], reason)

    def scoped_rate(self, group, name, model, context):
        """Для недоступного пути сохраняем число наблюдений без ложных 0%."""
        metric = self.rate(name if group == "path" else (group, name))
        reason = None
        if context and group not in ("path", context):
            reason = "Исключено фильтром контекста"
        elif model is False and (
            group in ("result", "historical")
            or (
                group == "path"
                and name not in ("calendar", "calendar_only", "forecast_requested", "multi_calendar")
            )
        ):
            reason = "Для выбранных культур нет погодного расчёта"
        elif model is True and (
            group == "calendar_only"
            or (group == "path" and name in ("calendar_only", "forecast_requested"))
        ):
            reason = "Расчёт уже доступен для выбранных культур"
        if reason:
            metric.update(unavailable=reason, share=None)
        return metric

    def compact(self, model=None, context=None):
        return {
            "visits": self.counts["visits"],
            **{
                name: self.stages[name]
                for name in ("landing_view", "calendar_view", "forecast_click", "forecast_view")
            },
            "with_model": self.counts["with_model"],
            "without_model": self.counts["without_model"],
            "forecast_requested": self.scoped_rate("path", "forecast_requested", model, context),
            "success": self.scoped_rate("path", "forecast_success", model, context),
            "activation": self.scoped_rate("path", "activation", model, context),
            "interest": self.scoped_rate("result", "interest", model, context),
            "calendar_interest": self.scoped_rate("calendar_only", "interest", model, context),
        }

    def build(self, model=None, context=None):
        times = sorted(self.seconds)
        metrics = {}
        for group, (_, names) in SECTIONS.items():
            metrics[group] = {}
            for name in names:
                metrics[group][name] = self.scoped_rate(group, name, model, context)
        return {
            "counts": {
                k: self.counts[k]
                for k in (
                    "visits",
                    "fixture_visits",
                    "unfinished",
                    "forecasts",
                    "answers",
                    "answered_visits",
                    "positive_visits",
                    "with_model",
                    "without_model",
                )
            },
            "stages": {k: {"events": self.events[k], "visits": self.stages[k]} for k in EVENTS},
            "metrics": metrics,
            "timing": {
                "seconds_p50": percentile(times, 0.5),
                "seconds_p90": percentile(times, 0.9),
                "included": len(times),
                "excluded": self.counts["time_excluded"],
            },
            "diagnostics": {k: self.quality[k] for k in QUALITY},
            "errors": {stage: self.rate(("error", stage)) for stage in STARTS},
            "error_codes": [
                {
                    "stage": s,
                    "code": c,
                    "visits": self.counts[(s, c)],
                    **ratio(self.hits[("error", s, c)], self.bases[("error", s)]),
                }
                for s, c in sorted(self.errors)
            ],
            "products": [
                {
                    "context": s,
                    "product_id": pid,
                    **self.rate(("product", s, pid), "Нет показов строки препарата"),
                }
                for s, pid in sorted(self.products)
            ],
        }
