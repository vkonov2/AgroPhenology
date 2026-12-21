"""Эталонные V1–V6 из §9.2. Только тестовые записи, без отправки событий."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from app.report_metrics import Totals, Visit

START = datetime(2026, 12, 19, 9, tzinfo=timezone(timedelta(hours=3)))
END = START + timedelta(hours=12)


def sample(i):
    start = START + timedelta(minutes=i)
    visit = Visit(
        {
            "id": uuid4(),
            "mode": "historical",
            "traffic_type": "external" if i < 6 else "internal",
            "created_at": start,
            "expires_at": start + timedelta(minutes=30),
            "analytics_version": 2,
            "app_version": "fixture",
            "device": "mobile" if i % 2 else "desktop",
            "utm_source": "garden" if i % 2 else "forum",
            "utm_medium": "other",
            "utm_campaign": "pilot_test",
            "utm_content": "unattributed",
        }
    )
    common = {"tab_id": uuid4(), "flow_id": uuid4(), "analytics_version": 2}

    def log(name, **attrs):
        seq = len(visit.events) + 1
        instant = start + timedelta(seconds=seq)
        visit.events.append(
            dict(
                name=name,
                seq=seq,
                event_id=uuid4(),
                occurred_at=instant,
                created_at=instant,
                **common,
                **attrs,
            )
        )
        return instant

    log("landing_view")
    if i == 4:
        log("map_open")
        log("map_cancel")
        return visit
    for j, crop in enumerate(
        {2: ["apple", "potato"], 3: ["pepper"], 5: ["onion"]}.get(i, ["potato"])
    ):
        if j:
            common = {"tab_id": common["tab_id"], "flow_id": uuid4(), "analytics_version": 2}
        common["crop_id"] = crop
        log("crop_selected")
        log("location_selected", method="list")
        instant = log("calendar_click")
        cid = common["calendar_id"] = uuid4()
        visit.calendars[cid] = {
            "id": cid,
            "flow_id": common["flow_id"],
            "crop_id": crop,
            "cell_id": "mo_01",
            "forecast_available": i != 3,
            "created_at": instant,
            "content_version": "fixture",
        }
        log("calendar_view", forecast_available=i != 3)
        if i == 3:
            log("forecast_unavailable_view")
            log("forecast_request_interest")
            log("interest_view", answer_context="calendar_only")
            return visit
        log("forecast_available_view")
        request = uuid4()
        instant = log("forecast_click", request_id=request)
        if i == 5:
            log("error_view", stage="forecast", error_code="timeout", request_id=request)
            return visit
        fid = common["forecast_id"] = uuid4()
        visit.forecasts[fid] = {
            "id": fid,
            "calendar_id": cid,
            "request_id": request,
            "crop_id": crop,
            "cell_id": "mo_01",
            "created_at": instant,
        }
        log("forecast_view", request_id=request)
        if i != 2:
            period = {
                "issue_id": "potato_blight",
                "context": "historical",
                "week_start": "2027-07-12",
                "advice_id": "fixture",
            }
            for event in (
                "advice_available_view",
                "advice_click",
                "advice_open",
                "product_list_view",
            ):
                log(event, **period)
            for event in ("product_item_view", "product_open"):
                log(event, product_id="test_product", **period)
    log("interest_view", answer_context="result")
    for rev in range(1, 3 if i == 2 else 2):
        operation = uuid4()
        choice = "interested" if rev == 1 else "later"
        fields = {"answer_context": "result", "answer_request_id": operation}
        log("interest_click", **fields)
        instant = log("interest_saved", choice=choice, **fields)
        visit.answers.append(
            dict(
                **fields,
                calendar_id=cid,
                forecast_id=fid,
                choice=choice,
                version=rev,
                created_at=instant,
                delivered_at=instant,
                latest=(i != 2 or rev == 2),
            )
        )
    return visit


def measure(*visits):
    counter = Totals()
    for visit in visits:
        counter.add(visit, END)
    return counter.build()


def test_reference_six_visits():
    report = measure(*(sample(i) for i in range(1, 6)))
    assert report["counts"] == {
        "visits": 5,
        "unfinished": 0,
        "forecasts": 3,
        "answers": 3,
        "answered_visits": 2,
        "positive_visits": 1,
        "with_model": 3,
        "without_model": 1,
    }
    assert report["stages"]["forecast_click"] == {"events": 4, "visits": 3}
    assert report["stages"]["forecast_view"] == {"events": 3, "visits": 2}
    assert report["stages"]["map_cancel"]["visits"] == 1
    m = report["metrics"]
    for group, metric, num, den in [
        ("path", "calendar", 4, 5),
        ("path", "forecast_success", 2, 3),
        ("path", "activation", 2, 5),
        ("path", "forecast_requested", 1, 1),
        ("path", "multi_forecast", 1, 2),
        ("path", "multi_calendar", 1, 4),
        ("historical", "advice_reach", 1, 2),
        ("historical", "advice_open", 1, 1),
        ("historical", "products", 1, 1),
        ("reference", "advice_open", 0, 0),
        ("result", "interest", 1, 2),
        ("calendar_only", "interest", 0, 1),
    ]:
        row = m[group][metric]
        assert (row["count"], row["base"], row["share"]) == (
            num,
            den,
            num / den if den else None,
        ), (group, metric)
    assert report["products"][0]["share"] == 1
    assert report["timing"]["included"] == 2
    assert report["errors"]["forecast"]["share"] == 1 / 3
    assert report["error_codes"][0]["code"] == "timeout"


@pytest.mark.parametrize(
    "event_name,flag",
    [("interest_click", "answer_without_click"), ("interest_view", "answer_without_view")],
)
def test_saved_answer_gap_not_an_inferred_visit_conversion(event_name, flag):
    visit = sample(1)
    visit.events = [e for e in visit.events if e["name"] != event_name]
    result = measure(visit)
    assert result["diagnostics"][flag] == 1
    assert result["counts"]["positive_visits"] == 1
    assert result["metrics"]["result"]["interest"]["count"] == 0


def test_order_uses_tab_flow_action_and_actual_operation():
    visit = sample(1)
    visit.events.reverse()  # доставка в обратном порядке
    assert measure(visit)["metrics"]["path"]["activation"]["count"] == 1
    rows = {r["name"]: r for r in visit.events}
    rows["forecast_view"]["tab_id"] = uuid4()
    rows["advice_open"]["week_start"] = "2027-07-19"
    rows["calendar_view"]["flow_id"] = uuid4()
    rows["interest_click"]["answer_request_id"] = uuid4()
    result = measure(visit)
    assert result["diagnostics"]["broken_link"] == 1
    paths = result["metrics"]["path"]
    assert (
        paths["forecast_success"]["count"]
        == paths["activation"]["count"]
        == paths["calendar"]["count"]
        == 0
    )
    assert result["metrics"]["historical"]["advice_open"]["count"] == 0
    assert result["metrics"]["result"]["response"]["count"] == 0


def test_wrong_sequence_clock_and_product_visibility():
    visit = sample(1)
    rows = {r["name"]: r for r in visit.events}
    rows["forecast_view"]["occurred_at"] = START
    rows["product_item_view"]["product_id"] = "something_else"
    rows["forecast_click"]["seq"] = rows["forecast_available_view"]["seq"]
    result = measure(visit)
    assert result["metrics"]["path"]["forecast_demand"]["count"] == 0
    assert result["products"][1]["share"] is None
    assert result["diagnostics"]["missing_sequence"] == 1
    assert result["timing"]["excluded"] == 1
    assert result["timing"]["seconds_p50"] is None


def test_attribution_never_moves_answer_or_early_exit_to_other_crop():
    apples = sample(2).subset("apple")
    assert measure(apples)["counts"]["answered_visits"] == 0
    assert measure(apples)["stages"]["forecast_view"]["visits"] == 1
    assert sample(4).subset("potato") is None
    assert sample(4).subset("unknown")
    assert sample(3).subset(model=True) is None
    assert not sample(1).subset(context="reference").answers


def test_empty():
    assert measure()["metrics"]["path"]["activation"]["share"] is None
