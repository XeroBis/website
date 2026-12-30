"""media: one date per viewing (film, book, episode, day of chapters)

Revision ID: 0026
Revises: 0025
Create Date: 2026-12-30 14:00:00.000000

`reading_sessions` (a start and a finish) becomes `viewings` (one date), and
the progress columns of `library_entries` are now read from them. Start dates
are dropped. Of what was seen before, only the last episode or chapter gets the
finish date; the date of the others is unknown.
"""

from collections import defaultdict
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0026"
down_revision: str | None = "0025"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _positions(counts: list[int], season: int | None, episode: int | None) -> list:
    """The episodes up to S/E, or all the known ones without a position."""
    if not episode and (season or 1) == 1:
        season, episode = len(counts), counts[-1] if counts else 0
    earlier = [
        (s, e) for s, n in enumerate(counts[: season - 1], 1) for e in range(1, n + 1)
    ]
    return earlier + [(season, e) for e in range(1, (episode or 0) + 1)]


def _parts(entry, last_run: bool, closed: bool) -> list[dict]:
    """What one time through covered, in order: the whole if it isn't known."""
    if entry.type == "series":
        counts = entry.season_episode_counts or []
        season, episode = entry.current_season, entry.current_episode
        started = bool(episode) or (season or 1) > 1
        if last_run and (started or not closed):
            seen = _positions(counts, season, episode) if started else []
        else:
            seen = _positions(counts, None, None)
        parts = [{"season": s, "episode": e} for s, e in seen]
    elif entry.type == "webtoon":
        chapter = entry.current_chapter if last_run else None
        if closed:
            chapter = chapter or entry.chapter_count
        parts = [{"chapter": chapter}] if chapter else []
    else:
        parts = []
    return parts or ([{}] if closed else [])


def _viewings(entry, sessions: list) -> tuple[list[dict], int]:
    """An entry's rows and its current run, from its sessions, oldest first."""
    in_parts = entry.type in ("series", "webtoon")
    runs = [(s.finished_on, s.finished_on is not None or s.undated) for s in sessions]
    if in_parts and not any(not closed for _, closed in runs):
        progressed = entry.current_episode or entry.current_chapter
        # Progress typed by hand, or whose open session was deleted.
        if entry.status in ("in_progress", "dropped") or (not runs and progressed):
            runs.append((None, False))
        elif not runs and entry.status == "done":
            runs.append((None, True))
    rows = []
    for number, (day, closed) in enumerate(runs, 1):
        parts = _parts(entry, number == len(runs), closed)
        for i, part in enumerate(parts, 1):
            rows.append(
                {
                    "library_entry_id": entry.id,
                    "viewed_on": day if i == len(parts) else None,
                    "run": number if in_parts else 1,
                    "season": None,
                    "episode": None,
                    "chapter": None,
                }
                | part
            )
    return rows, max(len(runs), 1) if in_parts else 1


def _status(entry, rows: list[dict], run: int) -> str:
    """A series or webtoon done before its known end is still in progress, and
    one with all its known episodes or chapters seen is done."""
    current = [r for r in rows if r["run"] == run]
    if entry.status == "dropped" or not current:
        return entry.status
    if entry.type == "series" and entry.season_episode_counts:
        counts = entry.season_episode_counts
        if any(c <= 0 for c in counts):
            return entry.status
        if any((r["season"] or 0) > len(counts) for r in current):
            return "in_progress" if entry.status == "want" else entry.status
        return "done" if len(current) >= sum(counts) else "in_progress"
    if entry.type == "webtoon" and entry.chapter_count:
        read = max(r["chapter"] or 0 for r in current)
        return "done" if read >= entry.chapter_count else "in_progress"
    if entry.type in ("series", "webtoon") and entry.status == "want":
        return "in_progress"
    return entry.status


def upgrade() -> None:
    viewings = op.create_table(
        "viewings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("library_entry_id", sa.Integer(), nullable=False),
        sa.Column("viewed_on", sa.Date(), nullable=True),
        sa.Column(
            "run", sa.SmallInteger(), server_default=sa.text("1"), nullable=False
        ),
        sa.Column("season", sa.SmallInteger(), nullable=True),
        sa.Column("episode", sa.SmallInteger(), nullable=True),
        sa.Column("chapter", sa.SmallInteger(), nullable=True),
        sa.CheckConstraint(
            "(season IS NULL) = (episode IS NULL)", name=op.f("ck_viewings_episode")
        ),
        sa.CheckConstraint(
            "chapter IS NULL OR episode IS NULL", name=op.f("ck_viewings_one_kind")
        ),
        sa.ForeignKeyConstraint(
            ["library_entry_id"],
            ["media.library_entries.id"],
            name=op.f("fk_viewings_library_entry_id_library_entries"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_viewings")),
        schema="media",
    )
    op.create_index(
        op.f("ix_media_viewings_library_entry_id"),
        "viewings",
        ["library_entry_id"],
        schema="media",
    )
    op.add_column(
        "library_entries",
        sa.Column(
            "run", sa.SmallInteger(), server_default=sa.text("1"), nullable=False
        ),
        schema="media",
    )

    db = op.get_bind()
    sessions = defaultdict(list)
    # Oldest first: undated ones, then by finish, the open one last.
    for s in db.execute(
        sa.text(
            "SELECT library_entry_id, finished_on, undated "
            "FROM media.reading_sessions "
            "ORDER BY undated DESC, finished_on NULLS LAST, id"
        )
    ):
        sessions[s.library_entry_id].append(s)
    entries = db.execute(
        sa.text(
            "SELECT e.id, e.status::text AS status, e.current_season, "
            "e.current_episode, e.current_chapter, i.type::text AS type, "
            "i.season_episode_counts, i.chapter_count "
            "FROM media.library_entries e "
            "JOIN media.media_items i ON i.id = e.media_item_id"
        )
    ).all()
    for entry in entries:
        rows, run = _viewings(entry, sessions[entry.id])
        if rows:
            op.bulk_insert(viewings, rows)
        db.execute(
            sa.text(
                "UPDATE media.library_entries SET run = :run, "
                "status = CAST(:status AS media.entry_status) WHERE id = :id"
            ),
            {"run": run, "status": _status(entry, rows, run), "id": entry.id},
        )

    op.drop_table("reading_sessions", schema="media")
    for column in ("current_season", "current_episode", "current_chapter"):
        op.drop_column("library_entries", column, schema="media")


def downgrade() -> None:
    """One session per time through, finished on its last date. Start dates and
    the dates of single episodes can't be brought back."""
    for column in ("current_season", "current_episode", "current_chapter"):
        op.add_column(
            "library_entries",
            sa.Column(column, sa.SmallInteger(), nullable=True),
            schema="media",
        )
    op.create_table(
        "reading_sessions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("library_entry_id", sa.Integer(), nullable=False),
        sa.Column("started_on", sa.Date(), nullable=True),
        sa.Column("finished_on", sa.Date(), nullable=True),
        sa.Column("undated", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.CheckConstraint(
            "NOT undated OR finished_on IS NULL",
            name=op.f("ck_reading_sessions_undated"),
        ),
        sa.ForeignKeyConstraint(
            ["library_entry_id"],
            ["media.library_entries.id"],
            name=op.f("fk_reading_sessions_library_entry_id_library_entries"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_reading_sessions")),
        schema="media",
    )
    op.create_index(
        op.f("ix_media_reading_sessions_library_entry_id"),
        "reading_sessions",
        ["library_entry_id"],
        schema="media",
    )
    op.create_index(
        "uq_reading_sessions_one_open",
        "reading_sessions",
        ["library_entry_id"],
        unique=True,
        schema="media",
        postgresql_where=sa.text("finished_on IS NULL AND NOT undated"),
    )
    # Films and books: one session per viewing.
    op.execute(
        "INSERT INTO media.reading_sessions (library_entry_id, finished_on, undated) "
        "SELECT v.library_entry_id, v.viewed_on, v.viewed_on IS NULL "
        "FROM media.viewings v JOIN media.library_entries e "
        "ON e.id = v.library_entry_id JOIN media.media_items i "
        "ON i.id = e.media_item_id WHERE i.type IN ('film', 'book')"
    )
    # Series and webtoons: one per finished run.
    op.execute(
        "INSERT INTO media.reading_sessions (library_entry_id, finished_on, undated) "
        "SELECT e.id, max(v.viewed_on), max(v.viewed_on) IS NULL "
        "FROM media.viewings v JOIN media.library_entries e "
        "ON e.id = v.library_entry_id JOIN media.media_items i "
        "ON i.id = e.media_item_id WHERE i.type IN ('series', 'webtoon') "
        "AND (v.run < e.run OR e.status = 'done') GROUP BY e.id, v.run"
    )
    # What is under way has an open session.
    op.execute(
        "INSERT INTO media.reading_sessions (library_entry_id) "
        "SELECT id FROM media.library_entries WHERE status = 'in_progress'"
    )
    op.execute(
        "UPDATE media.library_entries e SET current_season = p.season, "
        "current_episode = p.episode, current_chapter = p.chapter FROM ("
        "SELECT DISTINCT ON (library_entry_id, run) library_entry_id, run, "
        "season, episode, chapter FROM media.viewings "
        "ORDER BY library_entry_id, run, season DESC NULLS LAST, "
        "episode DESC NULLS LAST, chapter DESC NULLS LAST) p "
        "WHERE p.library_entry_id = e.id AND p.run = e.run"
    )
    op.drop_table("viewings", schema="media")
    op.drop_column("library_entries", "run", schema="media")
