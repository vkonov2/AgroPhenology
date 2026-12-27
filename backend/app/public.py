"""Белый список полей на границе публикации. Сырой импорт не сериализуется."""

from datetime import date
from typing import Literal
from uuid import UUID

from .schemas import Period, Record, Slug, Text


class PublicCrop(Record):
    crop_id: Slug
    title: Text
    disease_id: Slug | None
    disease_title: Text | None
    aliases: list[Text]
    forecast_issue_ids: list[Slug]
    calendar_available: bool
    forecast_available: bool
    reference_available: bool


class CalendarLayer(Record):
    kind: Literal["planting", "development", "harvest", "care", "observation"]
    title: Text
    start: date
    end: date
    precision: Text
    phase_id: Slug | None = None
    condition: str | None = None
    guidance: Text | None = None
    nutrients: list[Text] | None = None
    variant: str | None = None
    issue_id: Slug | None = None
    year_offset: int
    source_ref: Text
    content_version: Text


Reason = Literal[
    "available", "no_signal", "insufficient_data", "not_reviewed", "version_mismatch", "unavailable"
]


class Availability(Record):
    issue_id: Slug
    week_start: date | None = None
    can_open_issue: bool
    has_description: bool = False
    can_open_advice: bool
    reason: Reason


class Issue(Record):
    issue_id: Slug
    title: Text
    type: Literal["disease", "pest", "disorder"]
    condition: str | None = None


class SubstanceEntry(Record):
    name: Text
    kind: Literal["substance", "organism"]
    issue_ids: list[Slug]


class PublicCalendar(Record):
    calendar_id: UUID
    flow_id: UUID
    crop_id: Slug
    region: Literal["mo", "central_ru"]
    mode: Literal["demo", "historical"]
    year: Literal[2027]
    events: list[Period]
    content_version: Text
    applicability: Text
    layers: list[CalendarLayer]
    issues: list[Issue]
    availability: list[Availability]
    substance_guide: list[SubstanceEntry] | None = None


class Product(Record):
    product_id: Text
    title: Text
    form: Text
    composition: Text
    restrictions: Text
    source: Text
    instruction_url: Text
    checked_at: date


class ReviewedAdvice(Record):
    advice_id: Text | None = None
    revision: int | None = None
    status: Literal["reviewed", "unavailable", "demo"]
    reason: Reason
    checks: list[Text]
    actions: list[Text]
    active_substances: list[Text]
    sources: list[Text]
    products: list[Product]
    note: str


class IssueDetails(Issue):
    summary: str | None = None
    symptoms: list[Text] | None = None
    sources: list[Text] | None = None
    advice: ReviewedAdvice | None = None


class Inspection(Record):
    kind: Literal["prevention"]
    title: Text
    start: date
    end: date


class PublicAdvice(ReviewedAdvice):
    forecast_id: UUID
    week_start: date
    events: list[Inspection]
