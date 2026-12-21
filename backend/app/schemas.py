"""Схемы внешних данных и запросов. Неизвестные поля отклоняются."""

from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StrictInt,
    field_validator,
    model_validator,
)

Slug = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]{0,62}$")]
Text = Annotated[str, Field(min_length=1)]
EventName = Literal[
    "calendar_view",
    "forecast_click",
    "forecast_view",
    "week_open",
    "disease_open",
    "advice_open",
    "interest_click",
    "crop_change",
    "location_change",
    "error_view",
]


def canonical_uuid(value):
    if not isinstance(value, str) or str(UUID(value)) != value.lower():
        raise ValueError("Требуется UUID с дефисами")
    return value


ApiUUID = Annotated[UUID, BeforeValidator(canonical_uuid)]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ForecastInput(Record):
    calendar_id: ApiUUID | None = None
    request_id: ApiUUID
    crop_id: Slug
    cell_id: Slug
    year: Annotated[StrictInt, Field(ge=2027, le=2027)]


class EventInput(Record):
    event_id: ApiUUID
    name: EventName
    crop_id: Slug | None = None
    forecast_id: ApiUUID | None = None

    @field_validator("crop_id", "forecast_id", mode="before")
    @classmethod
    def omit_instead_of_null(cls, value):
        if value is None:
            raise ValueError("Необязательное поле можно пропустить")
        return value


class InterestInput(Record):
    forecast_id: ApiUUID
    choice: Literal["interested", "later"]


class Crop(Record):
    crop_id: Slug
    title: Text
    disease_id: Slug
    disease_title: Text


class Location(Record):
    cell_id: Slug
    title: Text
    region: Text


class Period(Record):
    kind: Literal["planting", "harvest"]
    title: Text
    start: date
    end: date

    @model_validator(mode="after")
    def check_period(self):
        if not (self.start.year == self.end.year == 2027 and self.start <= self.end):
            raise ValueError("Проверьте даты работ на 2027 год")
        return self


class Calendar(Record):
    crop_id: Slug
    year: Literal[2027]
    mode: Literal["demo"]
    region: Literal["mo"]
    events: list[Period]


class Media(Record):
    src: Annotated[str, Field(pattern=r"^/media/diseases/[A-Za-z0-9_-]+\.svg$")]
    alt: Text
    credit: Text
    license: Text


class Disease(Record):
    disease_id: Slug
    title: Text
    summary: Text
    symptoms: Annotated[list[Text], Field(min_length=2, max_length=4)]
    media: Annotated[list[Media], Field(min_length=1)]
    sources: list[Text]
    status: Literal["demo"]
