"""Выпуски календаря и журнал редакционных решений. Сырьё не выдаётся через API."""

import sqlalchemy as sa

from .db import array, metadata, reference, text, timestamp

releases = sa.Table(
    "catalog_releases",
    metadata,
    sa.Column("version", sa.Text, primary_key=True),
    text("digest"),
    array("hashes"),
    timestamp("created_at"),
    sa.Column("active", sa.Boolean, nullable=False),
    sa.Index("ix_catalog_active", "active", unique=True, postgresql_where=sa.text("active")),
)


def version():
    return reference("version", "catalog_releases.version")


sources = sa.Table(
    "catalog_sources",
    metadata,
    version(),
    text("source_ref"),
    text("sha256"),
    array("raw"),
    array("parsed"),
    text("status"),
    text("reason"),
    sa.PrimaryKeyConstraint("version", "source_ref"),
    sa.CheckConstraint("status IN ('imported','needs_review','rejected')"),
)
calendars = sa.Table(
    "catalog_calendars",
    metadata,
    version(),
    reference("crop_id", "crops.crop_id"),
    text("title"),
    array("aliases"),
    array("layers"),
    sa.PrimaryKeyConstraint("version", "crop_id"),
)
issues = sa.Table(
    "catalog_issues",
    metadata,
    version(),
    text("issue_id"),
    text("title"),
    text("type"),
    array("aliases"),
    sa.PrimaryKeyConstraint("version", "issue_id"),
    sa.CheckConstraint("type IN ('disease','pest','disorder')"),
)
crop_issues = sa.Table(
    "catalog_crop_issues",
    metadata,
    version(),
    text("crop_id"),
    text("issue_id"),
    text("source_ref"),
    text("condition"),
    sa.PrimaryKeyConstraint("version", "crop_id", "issue_id"),
    sa.ForeignKeyConstraint(
        ["version", "crop_id"], ["catalog_calendars.version", "catalog_calendars.crop_id"]
    ),
    sa.ForeignKeyConstraint(
        ["version", "issue_id"], ["catalog_issues.version", "catalog_issues.issue_id"]
    ),
    sa.ForeignKeyConstraint(
        ["version", "source_ref"], ["catalog_sources.version", "catalog_sources.source_ref"]
    ),
)
candidates = sa.Table(
    "catalog_candidates",
    metadata,
    version(),
    text("product_id"),
    text("title"),
    text("source_ref"),
    sa.PrimaryKeyConstraint("version", "product_id"),
    sa.ForeignKeyConstraint(
        ["version", "source_ref"], ["catalog_sources.version", "catalog_sources.source_ref"]
    ),
)

# Каждый объект и каждая версия его содержимого имеют независимую проверку.
# У веществ, продуктов, применений и советов разные строгие схемы в materials.py.
revisions = sa.Table(
    "catalog_revisions",
    metadata,
    text("kind"),
    text("item_id"),
    sa.Column("revision", sa.Integer, nullable=False),
    version(),
    array("body"),
    timestamp("created_at"),
    sa.PrimaryKeyConstraint("kind", "item_id", "revision"),
    sa.CheckConstraint("revision > 0"),
    sa.CheckConstraint("kind IN ('issue','advice','ingredient','product','use')"),
)
reviews = sa.Table(
    "catalog_reviews",
    metadata,
    sa.Column("id", sa.Integer, primary_key=True),
    text("kind"),
    text("item_id"),
    sa.Column("revision", sa.Integer, nullable=False),
    text("status"),
    text("reviewer"),
    text("reason"),
    array("sources"),
    sa.Column("checked_at", sa.Date),
    sa.Column("next_check", sa.Date),
    timestamp("created_at"),
    sa.ForeignKeyConstraint(
        ["kind", "item_id", "revision"],
        ["catalog_revisions.kind", "catalog_revisions.item_id", "catalog_revisions.revision"],
    ),
    sa.UniqueConstraint("kind", "item_id", "revision", "status"),
    sa.CheckConstraint("status IN ('draft','needs_review','reviewed','withdrawn','demo')"),
    sa.CheckConstraint(
        "status <> 'reviewed' OR (length(trim(reviewer)) > 0 AND checked_at IS NOT NULL "
        "AND next_check IS NOT NULL AND checked_at < next_check AND jsonb_array_length(sources) > 0)"
    ),
)
TABLES = releases, sources, calendars, issues, crop_issues, candidates, revisions, reviews
