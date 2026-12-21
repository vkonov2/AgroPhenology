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
forecasts = sa.Table(
    "forecasts",
    metadata,
    sa.Column("id", sa.Uuid, primary_key=True),
    reference("visit_id", "visits.id"),
    sa.Column("request_id", sa.Uuid, nullable=False),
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
    sa.Column("forecast_id", sa.Uuid, nullable=False),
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
