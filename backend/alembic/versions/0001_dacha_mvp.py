"""Dacha MVP

Revision ID: 0001
Revises:
Create Date: 2026-12-12 22:04:21.797770

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0001"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "cells",
        sa.Column("cell_id", sa.Text(), nullable=False),
        sa.Column("region", sa.Text(), nullable=False),
        sa.PrimaryKeyConstraint("cell_id"),
    )
    op.create_table(
        "diseases",
        sa.Column("disease_id", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("symptoms", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("media", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("sources", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("version", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reviewer", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "status <> 'reviewed' OR (reviewed_at IS NOT NULL AND length(trim(reviewer)) > 0 AND reviewer IS NOT NULL AND jsonb_array_length(sources) > 0 AND length(trim(version)) > 0)"
        ),
        sa.CheckConstraint("status IN ('demo', 'pending', 'reviewed')"),
        sa.PrimaryKeyConstraint("disease_id"),
    )
    op.create_table(
        "visits",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("mode", sa.Text(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column(
            "last_seen_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("mode IN ('demo', 'historical')"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token_hash"),
    )
    op.create_index(op.f("ix_visits_expires_at"), "visits", ["expires_at"], unique=False)
    op.create_table(
        "advice",
        sa.Column("disease_id", sa.Text(), nullable=False),
        sa.Column("level", sa.Text(), nullable=False),
        sa.Column("version", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("actions", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("active_substances", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("sources", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reviewer", sa.Text(), nullable=True),
        sa.CheckConstraint("level IN ('rare', 'recurring', 'frequent')"),
        sa.CheckConstraint(
            "status <> 'reviewed' OR (reviewed_at IS NOT NULL AND length(trim(reviewer)) > 0 AND reviewer IS NOT NULL AND jsonb_array_length(sources) > 0 AND length(trim(version)) > 0)"
        ),
        sa.CheckConstraint("status IN ('demo', 'pending', 'reviewed')"),
        sa.ForeignKeyConstraint(
            ["disease_id"],
            ["diseases.disease_id"],
        ),
        sa.PrimaryKeyConstraint("disease_id", "level", "version"),
    )
    op.create_table(
        "crops",
        sa.Column("crop_id", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("disease_id", sa.Text(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["disease_id"],
            ["diseases.disease_id"],
        ),
        sa.PrimaryKeyConstraint("crop_id"),
    )
    op.create_table(
        "locations",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("cell_id", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("normalized", sa.Text(), nullable=False),
        sa.Column("region", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["cell_id"],
            ["cells.cell_id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("cell_id", "normalized"),
    )
    op.create_table(
        "calendar_events",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("crop_id", sa.Text(), nullable=False),
        sa.Column("region", sa.Text(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("start", sa.Date(), nullable=False),
        sa.Column("end", sa.Date(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("version", sa.Text(), nullable=False),
        sa.CheckConstraint("kind IN ('planting','harvest')"),
        sa.CheckConstraint('start <= "end"'),
        sa.ForeignKeyConstraint(
            ["crop_id"],
            ["crops.crop_id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("crop_id", "region", "year", "kind", "start", "version"),
    )
    op.create_table(
        "forecasts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("visit_id", sa.Uuid(), nullable=False),
        sa.Column("request_id", sa.Uuid(), nullable=False),
        sa.Column("crop_id", sa.Text(), nullable=False),
        sa.Column("disease_id", sa.Text(), nullable=False),
        sa.Column("cell_id", sa.Text(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("mode", sa.Text(), nullable=False),
        sa.Column("model_version", sa.Text(), nullable=False),
        sa.Column("data_version", sa.Text(), nullable=False),
        sa.Column("result", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["cell_id"],
            ["cells.cell_id"],
        ),
        sa.ForeignKeyConstraint(
            ["crop_id"],
            ["crops.crop_id"],
        ),
        sa.ForeignKeyConstraint(
            ["disease_id"],
            ["diseases.disease_id"],
        ),
        sa.ForeignKeyConstraint(
            ["visit_id"],
            ["visits.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("visit_id", "id"),
        sa.UniqueConstraint("visit_id", "request_id"),
    )
    op.create_index("ix_forecasts_visit_time", "forecasts", ["visit_id", "created_at"], unique=False)
    op.execute("""
        CREATE FUNCTION forbid_forecast_update() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'Forecast snapshots are immutable';
        END;
        $$
    """)
    op.execute("""
        CREATE TRIGGER immutable_forecast BEFORE UPDATE ON forecasts
        FOR EACH ROW EXECUTE FUNCTION forbid_forecast_update()
    """)
    op.create_table(
        "events",
        sa.Column("event_id", sa.Uuid(), nullable=False),
        sa.Column("visit_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("crop_id", sa.Text(), nullable=True),
        sa.Column("forecast_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["crop_id"],
            ["crops.crop_id"],
        ),
        sa.ForeignKeyConstraint(
            ["visit_id", "forecast_id"],
            ["forecasts.visit_id", "forecasts.id"],
        ),
        sa.ForeignKeyConstraint(
            ["visit_id"],
            ["visits.id"],
        ),
        sa.PrimaryKeyConstraint("event_id"),
    )
    op.create_index("ix_events_visit_time", "events", ["visit_id", "created_at"], unique=False)
    op.create_index(
        "ix_one_view_per_forecast",
        "events",
        ["forecast_id"],
        unique=True,
        postgresql_where=sa.text("name = 'forecast_view'"),
    )
    op.create_table(
        "interests",
        sa.Column("visit_id", sa.Uuid(), nullable=False),
        sa.Column("forecast_id", sa.Uuid(), nullable=False),
        sa.Column("choice", sa.Text(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.CheckConstraint("choice IN ('interested','later')"),
        sa.ForeignKeyConstraint(
            ["visit_id", "forecast_id"],
            ["forecasts.visit_id", "forecasts.id"],
        ),
        sa.ForeignKeyConstraint(
            ["visit_id"],
            ["visits.id"],
        ),
        sa.PrimaryKeyConstraint("visit_id"),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table("interests")
    op.drop_index(
        "ix_one_view_per_forecast",
        table_name="events",
        postgresql_where=sa.text("name = 'forecast_view'"),
    )
    op.drop_index("ix_events_visit_time", table_name="events")
    op.drop_table("events")
    op.drop_index("ix_forecasts_visit_time", table_name="forecasts")
    op.drop_table("forecasts")
    op.execute("DROP FUNCTION forbid_forecast_update()")
    op.drop_table("calendar_events")
    op.drop_table("locations")
    op.drop_table("crops")
    op.drop_table("advice")
    op.drop_index(op.f("ix_visits_expires_at"), table_name="visits")
    op.drop_table("visits")
    op.drop_table("diseases")
    op.drop_table("cells")
