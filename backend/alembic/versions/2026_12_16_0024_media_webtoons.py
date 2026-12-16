"""media: webtoons (type, AniList source, chapter count and progress)

Revision ID: 0024
Revises: 0023
Create Date: 2026-12-16 18:00:00.000000

Postgres can't drop an enum value: the downgrade deletes the webtoons and the
AniList items, then rebuilds both enum types without the new values.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0024"
down_revision: str | None = "0023"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("ALTER TYPE media.media_type ADD VALUE IF NOT EXISTS 'webtoon'")
    op.execute("ALTER TYPE media.media_source ADD VALUE IF NOT EXISTS 'anilist'")
    op.add_column(
        "media_items",
        sa.Column("chapter_count", sa.SmallInteger(), nullable=True),
        schema="media",
    )
    op.add_column(
        "library_entries",
        sa.Column("current_chapter", sa.SmallInteger(), nullable=True),
        schema="media",
    )


def _rebuild_enum(name: str, column: str, values: tuple[str, ...]) -> None:
    listed = ", ".join(f"'{v}'" for v in values)
    op.execute(f"ALTER TYPE media.{name} RENAME TO {name}_old")
    op.execute(f"CREATE TYPE media.{name} AS ENUM ({listed})")
    op.execute(
        f"ALTER TABLE media.media_items ALTER COLUMN {column} "
        f"TYPE media.{name} USING {column}::text::media.{name}"
    )
    op.execute(f"DROP TYPE media.{name}_old")


def downgrade() -> None:
    gone = (
        "SELECT id FROM media.media_items WHERE type = 'webtoon' OR source = 'anilist'"
    )
    op.execute(f"DELETE FROM media.library_entries WHERE media_item_id IN ({gone})")
    op.execute(
        "DELETE FROM media.media_items WHERE type = 'webtoon' OR source = 'anilist'"
    )
    op.drop_column("library_entries", "current_chapter", schema="media")
    op.drop_column("media_items", "chapter_count", schema="media")
    _rebuild_enum("media_type", "type", ("book", "film", "series"))
    _rebuild_enum("media_source", "source", ("tmdb", "googlebooks", "manual"))
