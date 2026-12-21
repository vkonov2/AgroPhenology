"""Схема PostgreSQL. Даты календаря локальные, времена операций — timestamptz."""

from os import environ

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

engine = sa.create_engine(
    environ["DATABASE_URL"],
    pool_pre_ping=True,
    pool_timeout=4,
    hide_parameters=True,
    connect_args={"connect_timeout": 4},
)
metadata = sa.MetaData()


def timestamp(name: str) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())


def text(name: str) -> sa.Column:
    return sa.Column(name, sa.Text, nullable=False)


def array(name: str) -> sa.Column:
    return sa.Column(name, JSONB, nullable=False)


def reference(name: str, key: str, *, optional: bool = False) -> sa.Column:
    return sa.Column(name, sa.ForeignKey(key), nullable=optional)


def editorial_checks() -> tuple[sa.CheckConstraint, ...]:
    return (
        sa.CheckConstraint("status IN ('demo', 'pending', 'reviewed')"),
        sa.CheckConstraint(
            "status <> 'reviewed' OR (reviewed_at IS NOT NULL AND length(trim(reviewer)) > 0 "
            "AND reviewer IS NOT NULL AND jsonb_array_length(sources) > 0 AND length(trim(version)) > 0)"
        ),
    )


visits = sa.Table(
    "visits",
    metadata,
    sa.Column("id", sa.Uuid, primary_key=True),
    sa.Column("token_hash", sa.String(64), unique=True, nullable=False),
    text("mode"),
    sa.Column("traffic_type", sa.Text, nullable=False, server_default="unknown"),
    sa.Column("analytics_version", sa.Integer, nullable=False, server_default="1"),
    sa.Column("app_version", sa.Text, nullable=False, server_default="legacy"),
    sa.Column("device", sa.Text, nullable=False, server_default="unknown"),
    *[
        sa.Column(f"utm_{key}", sa.Text, nullable=False, server_default="unattributed")
        for key in ("source", "medium", "campaign", "content")
    ],
    timestamp("created_at"),
    timestamp("last_seen_at"),
    sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False, index=True),
    sa.CheckConstraint("mode IN ('demo', 'historical')"),
)
diseases = sa.Table(
    "diseases",
    metadata,
    sa.Column("disease_id", sa.Text, primary_key=True),
    text("title"),
    text("summary"),
    array("symptoms"),
    array("media"),
    array("sources"),
    text("version"),
    text("status"),
    sa.Column("reviewed_at", sa.DateTime(timezone=True)),
    sa.Column("reviewer", sa.Text),
    *editorial_checks(),
)
crops = sa.Table(
    "crops",
    metadata,
    sa.Column("crop_id", sa.Text, primary_key=True),
    text("title"),
    reference("disease_id", "diseases.disease_id", optional=True),
    sa.Column("position", sa.Integer, nullable=False),
)
cells = sa.Table(
    "cells",
    metadata,
    sa.Column("cell_id", sa.Text, primary_key=True),
    text("region"),
)
locations = sa.Table(
    "locations",
    metadata,
    sa.Column("id", sa.Integer, primary_key=True),
    reference("cell_id", "cells.cell_id"),
    text("title"),
    text("normalized"),
    text("region"),
    sa.UniqueConstraint("cell_id", "normalized"),
)
calendar_events = sa.Table(
    "calendar_events",
    metadata,
    sa.Column("id", sa.Integer, primary_key=True),
    reference("crop_id", "crops.crop_id"),
    text("region"),
    sa.Column("year", sa.Integer, nullable=False),
    text("kind"),
    sa.Column("start", sa.Date, nullable=False),
    sa.Column("end", sa.Date, nullable=False),
    text("title"),
    text("version"),
    sa.CheckConstraint('start <= "end"'),
    sa.CheckConstraint("kind IN ('planting','harvest')"),
    sa.UniqueConstraint("crop_id", "region", "year", "kind", "start", "version"),
)
calendars = sa.Table(
    "calendar_contexts",
    metadata,
    sa.Column("id", sa.Uuid, primary_key=True),
    reference("visit_id", "visits.id"),
    sa.Column("flow_id", sa.Uuid, nullable=False),
    reference("crop_id", "crops.crop_id"),
    text("cell_id"),
    text("content_version"),
    sa.Column("forecast_available", sa.Boolean, nullable=False),
    timestamp("created_at"),
    sa.UniqueConstraint("visit_id", "flow_id"),
    sa.UniqueConstraint("visit_id", "id"),
)


def calendar_link(table: str):
    return sa.ForeignKeyConstraint(
        ["visit_id", "calendar_id"],
        ["calendar_contexts.visit_id", "calendar_contexts.id"],
        name=f"fk_{table}_calendar",
    )


forecasts = sa.Table(
    "forecasts",
    metadata,
    sa.Column("id", sa.Uuid, primary_key=True),
    reference("visit_id", "visits.id"),
    sa.Column("request_id", sa.Uuid, nullable=False),
    sa.Column("calendar_id", sa.Uuid),
    calendar_link("forecasts"),
    reference("crop_id", "crops.crop_id"),
    reference("disease_id", "diseases.disease_id"),
    reference("cell_id", "cells.cell_id"),
    sa.Column("year", sa.Integer, nullable=False),
    text("mode"),
    text("model_version"),
    text("data_version"),
    array("result"),
    timestamp("created_at"),
    sa.UniqueConstraint("visit_id", "request_id"),
    sa.UniqueConstraint("visit_id", "id"),
    sa.Index("ix_forecasts_visit_time", "visit_id", "created_at"),
)
advice = sa.Table(
    "advice",
    metadata,
    reference("disease_id", "diseases.disease_id"),
    text("level"),
    text("version"),
    text("status"),
    array("actions"),
    array("active_substances"),
    array("sources"),
    sa.Column("reviewed_at", sa.DateTime(timezone=True)),
    sa.Column("reviewer", sa.Text),
    sa.PrimaryKeyConstraint("disease_id", "level", "version"),
    sa.CheckConstraint("level IN ('rare', 'recurring', 'frequent')"),
    *editorial_checks(),
)
events = sa.Table(
    "events",
    metadata,
    sa.Column("event_id", sa.Uuid, primary_key=True),
    reference("visit_id", "visits.id"),
    text("name"),
    sa.Column("analytics_version", sa.Integer, nullable=False, server_default="1"),
    sa.Column("occurred_at", sa.DateTime(timezone=True)),
    sa.Column("tab_id", sa.Uuid),
    sa.Column("seq", sa.Integer),
    sa.Column("flow_id", sa.Uuid),
    sa.Column("calendar_id", sa.Uuid),
    sa.Column("request_id", sa.Uuid),
    sa.Column("answer_request_id", sa.Uuid),
    sa.Column("props", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")),
    sa.Column("dedup_key", sa.String(64)),
    sa.Column("payload_hash", sa.String(64)),
    calendar_link("events"),
    sa.Index(
        "ix_event_view_key",
        "visit_id",
        "dedup_key",
        unique=True,
        postgresql_where=sa.text("dedup_key IS NOT NULL"),
    ),
    reference("crop_id", "crops.crop_id", optional=True),
    sa.Column("forecast_id", sa.Uuid),
    timestamp("created_at"),
    sa.ForeignKeyConstraint(["visit_id", "forecast_id"], ["forecasts.visit_id", "forecasts.id"]),
    sa.Index("ix_events_visit_time", "visit_id", "created_at"),
    sa.Index(
        "ix_one_view_per_forecast",
        "forecast_id",
        unique=True,
        postgresql_where=sa.text("name = 'forecast_view'"),
    ),
)
interests = sa.Table(
    "interests",
    metadata,
    sa.Column("visit_id", sa.ForeignKey("visits.id"), primary_key=True),
    sa.Column("forecast_id", sa.Uuid),
    sa.Column("calendar_id", sa.Uuid),
    sa.Column("answer_context", sa.Text, nullable=False, server_default="legacy"),
    sa.Column("answer_request_id", sa.Uuid),
    sa.Column("version", sa.Integer, nullable=False, server_default="0"),
    calendar_link("interests"),
    sa.CheckConstraint(
        "(answer_context='calendar_only' AND calendar_id IS NOT NULL AND forecast_id IS NULL) OR (answer_context IN ('result','legacy') AND forecast_id IS NOT NULL)",
        name="ck_answer_context",
    ),
    text("choice"),
    timestamp("created_at"),
    timestamp("updated_at"),
    sa.ForeignKeyConstraint(["visit_id", "forecast_id"], ["forecasts.visit_id", "forecasts.id"]),
    sa.CheckConstraint("choice IN ('interested','later')"),
)

forecast_support = sa.Table(
    "forecast_support",
    metadata,
    reference("crop_id", "crops.crop_id"),
    reference("disease_id", "diseases.disease_id"),
    sa.PrimaryKeyConstraint("crop_id", "disease_id"),
)

# Сама неизменяемая версия ответа служит и записью для доставки interest_saved.
answer_history = sa.Table(
    "answer_history",
    metadata,
    reference("visit_id", "visits.id"),
    sa.Column("version", sa.Integer, nullable=False),
    sa.Column("answer_request_id", sa.Uuid, nullable=False),
    sa.Column("forecast_id", sa.Uuid),
    sa.Column("calendar_id", sa.Uuid),
    text("choice"),
    text("answer_context"),
    timestamp("created_at"),
    sa.Column("delivered_at", sa.DateTime(timezone=True)),
    calendar_link("answer_history"),
    sa.PrimaryKeyConstraint("visit_id", "version"),
    sa.UniqueConstraint("visit_id", "answer_request_id"),
    sa.ForeignKeyConstraint(["visit_id", "forecast_id"], ["forecasts.visit_id", "forecasts.id"]),
    sa.CheckConstraint("choice IN ('interested','later')"),
    sa.CheckConstraint("answer_context IN ('calendar_only','result','legacy')"),
    sa.Index(
        "ix_pending_answers",
        "created_at",
        postgresql_where=sa.text("delivered_at IS NULL AND answer_context <> 'legacy'"),
    ),
)
