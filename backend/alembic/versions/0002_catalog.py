"""Digital Dacha v0.5 · catalog."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "catalog_releases",
        sa.Column("version", sa.Text(), nullable=False),
        sa.Column("digest", sa.Text(), nullable=False),
        sa.Column("hashes", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.PrimaryKeyConstraint("version"),
    )
    op.create_index(
        "ix_catalog_active",
        "catalog_releases",
        ["active"],
        unique=True,
        postgresql_where=sa.text("active"),
    )
    op.create_table(
        "catalog_issues",
        sa.Column("version", sa.Text(), nullable=False),
        sa.Column("issue_id", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("type", sa.Text(), nullable=False),
        sa.Column("aliases", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.CheckConstraint("type IN ('disease','pest','disorder')"),
        sa.ForeignKeyConstraint(
            ["version"],
            ["catalog_releases.version"],
        ),
        sa.PrimaryKeyConstraint("version", "issue_id"),
    )
    op.create_table(
        "catalog_revisions",
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("item_id", sa.Text(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("version", sa.Text(), nullable=False),
        sa.Column("body", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.CheckConstraint("kind IN ('issue','advice','ingredient','product','use')"),
        sa.CheckConstraint("revision > 0"),
        sa.ForeignKeyConstraint(
            ["version"],
            ["catalog_releases.version"],
        ),
        sa.PrimaryKeyConstraint("kind", "item_id", "revision"),
    )
    op.create_table(
        "catalog_sources",
        sa.Column("version", sa.Text(), nullable=False),
        sa.Column("source_ref", sa.Text(), nullable=False),
        sa.Column("sha256", sa.Text(), nullable=False),
        sa.Column("raw", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("parsed", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.CheckConstraint("status IN ('imported','needs_review','rejected')"),
        sa.ForeignKeyConstraint(
            ["version"],
            ["catalog_releases.version"],
        ),
        sa.PrimaryKeyConstraint("version", "source_ref"),
    )
    op.create_table(
        "catalog_calendars",
        sa.Column("version", sa.Text(), nullable=False),
        sa.Column("crop_id", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("aliases", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("layers", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.ForeignKeyConstraint(
            ["crop_id"],
            ["crops.crop_id"],
        ),
        sa.ForeignKeyConstraint(
            ["version"],
            ["catalog_releases.version"],
        ),
        sa.PrimaryKeyConstraint("version", "crop_id"),
    )
    op.create_table(
        "catalog_candidates",
        sa.Column("version", sa.Text(), nullable=False),
        sa.Column("product_id", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("source_ref", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["version", "source_ref"],
            ["catalog_sources.version", "catalog_sources.source_ref"],
        ),
        sa.ForeignKeyConstraint(
            ["version"],
            ["catalog_releases.version"],
        ),
        sa.PrimaryKeyConstraint("version", "product_id"),
    )
    op.create_table(
        "catalog_reviews",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("item_id", sa.Text(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("reviewer", sa.Text(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("sources", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("checked_at", sa.Date(), nullable=True),
        sa.Column("next_check", sa.Date(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.CheckConstraint(
            "status <> 'reviewed' OR (length(trim(reviewer)) > 0 AND checked_at IS NOT NULL AND next_check IS NOT NULL AND checked_at < next_check AND jsonb_array_length(sources) > 0)"
        ),
        sa.CheckConstraint("status IN ('draft','needs_review','reviewed','withdrawn','demo')"),
        sa.ForeignKeyConstraint(
            ["kind", "item_id", "revision"],
            ["catalog_revisions.kind", "catalog_revisions.item_id", "catalog_revisions.revision"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("kind", "item_id", "revision", "status"),
    )
    op.create_table(
        "forecast_support",
        sa.Column("crop_id", sa.Text(), nullable=False),
        sa.Column("disease_id", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["crop_id"],
            ["crops.crop_id"],
        ),
        sa.ForeignKeyConstraint(
            ["disease_id"],
            ["diseases.disease_id"],
        ),
        sa.PrimaryKeyConstraint("crop_id", "disease_id"),
    )
    op.create_table(
        "catalog_crop_issues",
        sa.Column("version", sa.Text(), nullable=False),
        sa.Column("crop_id", sa.Text(), nullable=False),
        sa.Column("issue_id", sa.Text(), nullable=False),
        sa.Column("source_ref", sa.Text(), nullable=False),
        sa.Column("condition", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["version", "crop_id"],
            ["catalog_calendars.version", "catalog_calendars.crop_id"],
        ),
        sa.ForeignKeyConstraint(
            ["version", "issue_id"],
            ["catalog_issues.version", "catalog_issues.issue_id"],
        ),
        sa.ForeignKeyConstraint(
            ["version", "source_ref"],
            ["catalog_sources.version", "catalog_sources.source_ref"],
        ),
        sa.ForeignKeyConstraint(
            ["version"],
            ["catalog_releases.version"],
        ),
        sa.PrimaryKeyConstraint("version", "crop_id", "issue_id"),
    )
    op.alter_column("crops", "disease_id", existing_type=sa.TEXT(), nullable=True)

    op.execute("""INSERT INTO forecast_support (crop_id, disease_id)
        SELECT crop_id, disease_id FROM crops WHERE disease_id IS NOT NULL
        AND crop_id IN ('potato','apple','strawberry','tomato','cucumber','onion')""")


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM catalog_reviews)")):
        raise RuntimeError("Archive editorial changes and restore the pre-upgrade backup separately")

    op.drop_table("catalog_crop_issues")
    op.drop_table("forecast_support")
    op.drop_table("catalog_reviews")
    op.drop_table("catalog_candidates")
    op.drop_table("catalog_calendars")
    op.drop_table("catalog_sources")
    op.drop_table("catalog_revisions")
    op.drop_table("catalog_issues")
    op.drop_index("ix_catalog_active", table_name="catalog_releases", postgresql_where=sa.text("active"))
    op.drop_table("catalog_releases")
    op.execute("""DELETE FROM crops WHERE disease_id IS NULL AND crop_id IN
        ('winter_garlic','zucchini','pumpkin','pepper','gooseberry','currant','plum','pear')""")
    op.alter_column("crops", "disease_id", existing_type=sa.Text(), nullable=False)
