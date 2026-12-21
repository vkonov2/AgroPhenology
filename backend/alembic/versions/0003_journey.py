"""Digital Dacha v0.5 · journey."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "calendar_contexts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("visit_id", sa.Uuid(), nullable=False),
        sa.Column("flow_id", sa.Uuid(), nullable=False),
        sa.Column("crop_id", sa.Text(), nullable=False),
        sa.Column("cell_id", sa.Text(), nullable=False),
        sa.Column("content_version", sa.Text(), nullable=False),
        sa.Column("forecast_available", sa.Boolean(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["crop_id"],
            ["crops.crop_id"],
        ),
        sa.ForeignKeyConstraint(
            ["visit_id"],
            ["visits.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("visit_id", "flow_id"),
        sa.UniqueConstraint("visit_id", "id"),
    )
    op.create_table(
        "answer_history",
        sa.Column("visit_id", sa.Uuid(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("answer_request_id", sa.Uuid(), nullable=False),
        sa.Column("forecast_id", sa.Uuid(), nullable=True),
        sa.Column("calendar_id", sa.Uuid(), nullable=True),
        sa.Column("choice", sa.Text(), nullable=False),
        sa.Column("answer_context", sa.Text(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("answer_context IN ('calendar_only','result','legacy')"),
        sa.CheckConstraint("choice IN ('interested','later')"),
        sa.ForeignKeyConstraint(
            ["visit_id", "calendar_id"],
            ["calendar_contexts.visit_id", "calendar_contexts.id"],
            name="fk_answer_history_calendar",
        ),
        sa.ForeignKeyConstraint(
            ["visit_id", "forecast_id"],
            ["forecasts.visit_id", "forecasts.id"],
        ),
        sa.ForeignKeyConstraint(
            ["visit_id"],
            ["visits.id"],
        ),
        sa.PrimaryKeyConstraint("visit_id", "version"),
        sa.UniqueConstraint("visit_id", "answer_request_id"),
    )
    op.create_index(
        "ix_pending_answers",
        "answer_history",
        ["created_at"],
        unique=False,
        postgresql_where=sa.text("delivered_at IS NULL AND answer_context <> 'legacy'"),
    )
    op.add_column(
        "events", sa.Column("analytics_version", sa.Integer(), server_default="1", nullable=False)
    )
    op.add_column("events", sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("events", sa.Column("tab_id", sa.Uuid(), nullable=True))
    op.add_column("events", sa.Column("seq", sa.Integer(), nullable=True))
    op.add_column("events", sa.Column("flow_id", sa.Uuid(), nullable=True))
    op.add_column("events", sa.Column("calendar_id", sa.Uuid(), nullable=True))
    op.add_column("events", sa.Column("request_id", sa.Uuid(), nullable=True))
    op.add_column("events", sa.Column("answer_request_id", sa.Uuid(), nullable=True))
    op.add_column(
        "events",
        sa.Column(
            "props",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
    )
    op.add_column("events", sa.Column("dedup_key", sa.String(length=64), nullable=True))
    op.add_column("events", sa.Column("payload_hash", sa.String(length=64), nullable=True))
    op.create_index(
        "ix_event_view_key",
        "events",
        ["visit_id", "dedup_key"],
        unique=True,
        postgresql_where=sa.text("dedup_key IS NOT NULL"),
    )
    op.create_foreign_key(
        "fk_events_calendar",
        "events",
        "calendar_contexts",
        ["visit_id", "calendar_id"],
        ["visit_id", "id"],
    )
    op.add_column("forecasts", sa.Column("calendar_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_forecasts_calendar",
        "forecasts",
        "calendar_contexts",
        ["visit_id", "calendar_id"],
        ["visit_id", "id"],
    )
    op.add_column("interests", sa.Column("calendar_id", sa.Uuid(), nullable=True))
    op.add_column(
        "interests", sa.Column("answer_context", sa.Text(), server_default="legacy", nullable=False)
    )
    op.add_column("interests", sa.Column("answer_request_id", sa.Uuid(), nullable=True))
    op.add_column("interests", sa.Column("version", sa.Integer(), server_default="0", nullable=False))
    op.alter_column("interests", "forecast_id", existing_type=sa.UUID(), nullable=True)
    op.create_foreign_key(
        "fk_interests_calendar",
        "interests",
        "calendar_contexts",
        ["visit_id", "calendar_id"],
        ["visit_id", "id"],
    )
    op.add_column(
        "visits", sa.Column("traffic_type", sa.Text(), server_default="unknown", nullable=False)
    )
    op.add_column(
        "visits", sa.Column("analytics_version", sa.Integer(), server_default="1", nullable=False)
    )
    op.add_column("visits", sa.Column("app_version", sa.Text(), server_default="legacy", nullable=False))
    op.add_column("visits", sa.Column("device", sa.Text(), server_default="unknown", nullable=False))
    op.add_column(
        "visits", sa.Column("utm_source", sa.Text(), server_default="unattributed", nullable=False)
    )
    op.add_column(
        "visits", sa.Column("utm_medium", sa.Text(), server_default="unattributed", nullable=False)
    )
    op.add_column(
        "visits", sa.Column("utm_campaign", sa.Text(), server_default="unattributed", nullable=False)
    )
    op.add_column(
        "visits", sa.Column("utm_content", sa.Text(), server_default="unattributed", nullable=False)
    )

    op.create_check_constraint(
        "ck_answer_context",
        "interests",
        "(answer_context='calendar_only' AND calendar_id IS NOT NULL AND forecast_id IS NULL) OR "
        "(answer_context IN ('result','legacy') AND forecast_id IS NOT NULL)",
    )


def downgrade() -> None:
    if op.get_bind().scalar(
        sa.text("""SELECT EXISTS (SELECT FROM answer_history)
        OR EXISTS (SELECT FROM calendar_contexts) OR EXISTS (SELECT FROM visits WHERE analytics_version = 2)
        OR EXISTS (SELECT FROM events WHERE analytics_version = 2)""")
    ):
        raise RuntimeError("New visit data present. Restore the pre-upgrade backup separately.")
    op.drop_constraint("ck_answer_context", "interests", type_="check")
    op.drop_column("visits", "utm_content")
    op.drop_column("visits", "utm_campaign")
    op.drop_column("visits", "utm_medium")
    op.drop_column("visits", "utm_source")
    op.drop_column("visits", "device")
    op.drop_column("visits", "app_version")
    op.drop_column("visits", "analytics_version")
    op.drop_column("visits", "traffic_type")
    op.drop_constraint("fk_interests_calendar", "interests", type_="foreignkey")
    op.alter_column("interests", "forecast_id", existing_type=sa.UUID(), nullable=False)
    op.drop_column("interests", "version")
    op.drop_column("interests", "answer_request_id")
    op.drop_column("interests", "answer_context")
    op.drop_column("interests", "calendar_id")
    op.drop_constraint("fk_forecasts_calendar", "forecasts", type_="foreignkey")
    op.drop_column("forecasts", "calendar_id")
    op.drop_constraint("fk_events_calendar", "events", type_="foreignkey")
    op.drop_index(
        "ix_event_view_key", table_name="events", postgresql_where=sa.text("dedup_key IS NOT NULL")
    )
    op.drop_column("events", "payload_hash")
    op.drop_column("events", "dedup_key")
    op.drop_column("events", "props")
    op.drop_column("events", "answer_request_id")
    op.drop_column("events", "request_id")
    op.drop_column("events", "calendar_id")
    op.drop_column("events", "flow_id")
    op.drop_column("events", "seq")
    op.drop_column("events", "tab_id")
    op.drop_column("events", "occurred_at")
    op.drop_column("events", "analytics_version")
    op.drop_index(
        "ix_pending_answers",
        table_name="answer_history",
        postgresql_where=sa.text("delivered_at IS NULL AND answer_context <> 'legacy'"),
    )
    op.drop_table("answer_history")
    op.drop_table("calendar_contexts")
