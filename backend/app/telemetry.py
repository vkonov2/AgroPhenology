"""Договор клиентского журнала v2. Одни правила для приёма и документации."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import (
    AwareDatetime,
    Field,
    StrictBool,
    StrictInt,
    field_validator,
    model_validator,
)

from .schemas import ApiUUID, Record, Slug

# Отсутствие значения означает, что поля в запросе нет. Нельзя передать null.
CAL = {"calendar_id", "crop_id"}
RESULT = CAL | {"forecast_id"}
DETAIL = CAL | {"context", "issue_id"}
PRODUCT = DETAIL | {"product_id", "advice_id"}
ANSWER = CAL | {"answer_context"}
RULES = {
    **dict.fromkeys(
        (
            "landing_view",
            "crop_selector_open",
            "crop_search_empty",
            "location_selector_open",
            "map_open",
            "map_cancel",
        ),
        frozenset(),
    ),
    "crop_selected": {"crop_id"},
    "location_selected": {"method"},
    "calendar_click": {"crop_id"},
    "calendar_view": CAL | {"forecast_available"},
    **dict.fromkeys(
        (
            "location_change",
            "crop_change",
            "forecast_available_view",
            "forecast_unavailable_view",
            "forecast_request_interest",
            "care_open",
        ),
        CAL,
    ),
    "forecast_click": CAL | {"request_id"},
    "forecast_view": RESULT | {"request_id"},
    "week_open": RESULT | {"week_start"},
    **dict.fromkeys(
        ("disease_open", "issue_open", "advice_available_view", "advice_click", "advice_open"), DETAIL
    ),
    "product_list_view": DETAIL | {"advice_id"},
    **dict.fromkeys(("product_item_view", "product_open", "instruction_click"), PRODUCT),
    "interest_view": ANSWER,
    "interest_click": ANSWER | {"answer_request_id"},
    "error_view": {"stage", "error_code"},
}
BASE = {"event_id", "name", "tab_id", "occurred_at", "flow_id", "seq", "analytics_version"}
EXTRAS = {
    "error_view": RESULT | {"request_id", "answer_request_id"},
    "advice_available_view": {"advice_id"},
    "advice_click": {"advice_id"},
    "advice_open": {"advice_id"},
}
ItemID = Annotated[str, Field(pattern="^[a-z0-9][a-z0-9_:.\\-]{0,95}$")]


class UserEvent(Record):
    event_id: ApiUUID
    name: Literal[
        "landing_view",
        "crop_selector_open",
        "crop_search_empty",
        "location_selector_open",
        "map_open",
        "map_cancel",
        "crop_selected",
        "location_selected",
        "calendar_click",
        "calendar_view",
        "location_change",
        "crop_change",
        "forecast_available_view",
        "forecast_unavailable_view",
        "forecast_request_interest",
        "care_open",
        "forecast_click",
        "forecast_view",
        "week_open",
        "disease_open",
        "issue_open",
        "advice_available_view",
        "advice_click",
        "advice_open",
        "product_list_view",
        "product_item_view",
        "product_open",
        "instruction_click",
        "interest_view",
        "interest_click",
        "error_view",
    ]
    analytics_version: Literal[2]
    occurred_at: AwareDatetime
    tab_id: ApiUUID
    seq: Annotated[StrictInt, Field(ge=1, le=2147483647)]
    flow_id: ApiUUID
    crop_id: Slug | None = None
    calendar_id: ApiUUID | None = None
    forecast_id: ApiUUID | None = None
    request_id: ApiUUID | None = None
    answer_request_id: ApiUUID | None = None
    forecast_available: StrictBool | None = None
    week_start: Annotated[str, Field(pattern=r"^2027-\d\d-\d\d$")] | None = None
    context: Literal["reference", "historical"] | None = None
    answer_context: Literal["calendar_only", "result"] | None = None
    issue_id: Slug | None = None
    advice_id: ItemID | None = None
    product_id: ItemID | None = None
    method: Literal["list", "map", "manual", "geolocation"] | None = None
    stage: Literal["form", "map", "calendar", "forecast", "material", "interest"] | None = None
    error_code: (
        Literal["unavailable", "network", "timeout", "invalid", "expired", "conflict", "unknown"] | None
    ) = None

    @field_validator("occurred_at", mode="before")
    @classmethod
    def iso_time(cls, value):
        if (
            not isinstance(value, str)
            or "T" not in value
            or not 1 < datetime.fromisoformat(value).year < 9999
        ):
            raise ValueError("Нужна дата со временем")
        return value

    @model_validator(mode="after")
    def fields_for_action(self):
        required = BASE | RULES[self.name]
        if self.context == "historical":
            required |= {"forecast_id", "week_start"}
        if self.answer_context == "result":
            required |= {"forecast_id"}
        if not required <= self.model_fields_set <= required | EXTRAS.get(self.name, set()):
            raise ValueError("Проверьте параметры события")
        if any(getattr(self, k) is None for k in self.model_fields_set):
            raise ValueError("Пустое поле запрещено")
        return self


class Answer(Record):
    calendar_id: ApiUUID
    forecast_id: ApiUUID | None = None
    choice: Literal["interested", "later"]
    answer_context: Literal["calendar_only", "result"]
    answer_request_id: ApiUUID
    expected_version: Annotated[StrictInt, Field(ge=0, le=2147483646)]

    @model_validator(mode="after")
    def coherent(self):
        if (self.answer_context == "result") != bool(self.forecast_id):
            raise ValueError("Нужен связанный контекст ответа")
        return self
