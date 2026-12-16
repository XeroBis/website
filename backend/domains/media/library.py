"""The read side of a user's media library: entries, book series and journal.

Every function takes `(db, user, …)` and returns the API schemas, so the REST
routes and any other caller (the MCP tools) answer the same thing. Nothing
here depends on FastAPI: an entry or series that isn't the user's raises
`NotFoundError`, which the router turns into a 404.
"""

import calendar
from datetime import date

from sqlalchemy import any_, func, literal, or_, select
from sqlalchemy.orm import Query, Session, contains_eager, selectinload

from core.models import User
from domains.media import rules, schemas, sources
from domains.media.models import (
    BookSeries,
    EntryStatus,
    LibraryEntry,
    MediaItem,
    MediaType,
    ReadingSession,
)


class NotFoundError(LookupError):
    """No such entry or series in the user's library."""


# ── serializers ──────────────────────────────────────────────────────────────


def _summary_fields(entry: LibraryEntry) -> dict:
    progress = rules.progress(entry)
    finished = [s.finished_on for s in entry.sessions if s.finished_on]
    return dict(
        id=entry.id,
        status=entry.status,
        rating=entry.rating,
        owned=entry.owned,
        current_season=entry.current_season,
        current_episode=entry.current_episode,
        current_chapter=entry.current_chapter,
        series_id=entry.series_id,
        series_name=entry.series.name if entry.series else None,
        series_volume=entry.series_volume,
        added_at=entry.added_at,
        updated_at=entry.updated_at,
        last_finished_on=max(finished, default=None),
        progress=(
            schemas.SeriesProgress(watched=progress[0], total=progress[1])
            if progress
            else None
        ),
        at_last_known_episode=rules.at_last_known_episode(entry),
        item=schemas.MediaItemOut.model_validate(entry.media_item),
    )


def summary(entry: LibraryEntry) -> schemas.EntrySummary:
    return schemas.EntrySummary(**_summary_fields(entry))


def detail(entry: LibraryEntry) -> schemas.EntryDetail:
    return schemas.EntryDetail(
        **_summary_fields(entry),
        notes=entry.notes,
        sessions=[schemas.SessionOut.model_validate(s) for s in entry.sessions],
    )


def _volume_order(entry: LibraryEntry) -> tuple[bool, int, str, int]:
    # By number, unnumbered last by title.
    volume = entry.series_volume
    return (volume is None, volume or 0, entry.media_item.title.lower(), entry.id)


def series_out(series: BookSeries, entries: list[LibraryEntry]) -> schemas.SeriesOut:
    entries = sorted(entries, key=_volume_order)
    cover = next((e for e in entries if e.media_item.has_cover), None) or next(
        iter(entries), None
    )
    return schemas.SeriesOut(
        id=series.id,
        name=series.name,
        volumes=len(entries),
        read=sum(e.status == EntryStatus.done for e in entries),
        owned=sum(e.owned for e in entries),
        cover_item=(
            schemas.MediaItemOut.model_validate(cover.media_item) if cover else None
        ),
    )


def series_detail(db: Session, user: User, series: BookSeries) -> schemas.SeriesDetail:
    entries = sorted(
        entries_query(db, user).filter(LibraryEntry.series_id == series.id).all(),
        key=_volume_order,
    )
    return schemas.SeriesDetail(
        **series_out(series, entries).model_dump(),
        entries=[summary(e) for e in entries],
    )


# ── rows ─────────────────────────────────────────────────────────────────────


def entries_query(db: Session, user: User) -> Query[LibraryEntry]:
    """The user's entries, with media item and sessions loaded."""
    return (
        db.query(LibraryEntry)
        .join(LibraryEntry.media_item)
        .options(
            contains_eager(LibraryEntry.media_item),
            selectinload(LibraryEntry.sessions),
        )
        .filter(LibraryEntry.user_id == user.id)
    )


def find_entry(db: Session, user: User, entry_id: int) -> LibraryEntry:
    entry = entries_query(db, user).filter(LibraryEntry.id == entry_id).first()
    if entry is None:
        raise NotFoundError("Entry not found")
    return entry


def find_series(db: Session, user: User, series_id: int) -> BookSeries:
    series = db.get(BookSeries, series_id)
    if series is None or series.user_id != user.id:
        raise NotFoundError("Series not found")
    return series


# ── reads ────────────────────────────────────────────────────────────────────


def list_library(
    db: Session,
    user: User,
    *,
    shelf: schemas.Shelf | None = None,
    type: MediaType | None = None,
    status: EntryStatus | None = None,
    owned: bool | None = None,
    genre: str | None = None,
    q: str | None = None,
    sort: schemas.LibrarySort = "added",
) -> list[schemas.EntrySummary]:
    query = entries_query(db, user)
    if shelf is not None:
        query = query.filter(MediaItem.type.in_(schemas.SHELF_TYPES[shelf]))
    if type is not None:
        query = query.filter(MediaItem.type == type)
    if status is not None:
        query = query.filter(LibraryEntry.status == status)
    if owned is not None:
        query = query.filter(LibraryEntry.owned.is_(owned))
    if genre:
        query = query.filter(literal(genre) == any_(MediaItem.genres))
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        query = query.filter(
            or_(
                MediaItem.title.ilike(pattern),
                MediaItem.title_fr.ilike(pattern),
                MediaItem.original_title.ilike(pattern),
                MediaItem.creators.ilike(pattern),
            )
        )

    last_finished = (
        select(func.max(ReadingSession.finished_on))
        .where(ReadingSession.library_entry_id == LibraryEntry.id)
        .correlate(LibraryEntry)
        .scalar_subquery()
    )
    # The title the viewer sees: French when known for French viewers.
    shown_title = (
        func.coalesce(MediaItem.title_fr, MediaItem.title)
        if sources.language(user.language) == "fr"
        else MediaItem.title
    )
    newest = (LibraryEntry.added_at.desc(), LibraryEntry.id.desc())
    order = {
        "added": newest,
        "title": (func.lower(shown_title), LibraryEntry.id),
        "year": (MediaItem.year.desc().nulls_last(), func.lower(shown_title)),
        "rating": (LibraryEntry.rating.desc().nulls_last(), *newest),
        "finished": (last_finished.desc().nulls_last(), *newest),
    }[sort]
    return [summary(e) for e in query.order_by(*order).all()]


def library_genres(
    db: Session, user: User, shelf: schemas.Shelf | None = None
) -> list[str]:
    """Distinct genres across the user's library (or one shelf)."""
    genre = func.unnest(MediaItem.genres).label("genre")
    query = (
        db.query(genre)
        .join(LibraryEntry, LibraryEntry.media_item_id == MediaItem.id)
        .filter(LibraryEntry.user_id == user.id)
    )
    if shelf is not None:
        query = query.filter(MediaItem.type.in_(schemas.SHELF_TYPES[shelf]))
    rows = query.distinct().all()
    return sorted((r.genre for r in rows), key=str.lower)


def get_entry(db: Session, user: User, entry_id: int) -> schemas.EntryDetail:
    return detail(find_entry(db, user, entry_id))


def list_series(db: Session, user: User) -> list[schemas.SeriesOut]:
    all_series = (
        db.query(BookSeries)
        .filter(BookSeries.user_id == user.id)
        .order_by(func.lower(BookSeries.name), BookSeries.id)
        .all()
    )
    by_series: dict[int, list[LibraryEntry]] = {s.id: [] for s in all_series}
    for entry in entries_query(db, user).filter(LibraryEntry.series_id.isnot(None)):
        by_series[entry.series_id].append(entry)
    return [series_out(s, by_series[s.id]) for s in all_series]


def get_series(db: Session, user: User, series_id: int) -> schemas.SeriesDetail:
    return series_detail(db, user, find_series(db, user, series_id))


def journal(
    db: Session,
    user: User,
    *,
    year: int,
    month: int | None = None,
    type: MediaType | None = None,
    event: schemas.JournalEvent | None = None,
) -> list[schemas.JournalEntry]:
    """Each session's start and finish inside the month (or the whole year),
    newest first."""
    if month is None:
        first, last = date(year, 1, 1), date(year, 12, 31)
    else:
        first = date(year, month, 1)
        last = date(year, month, calendar.monthrange(year, month)[1])

    query = entries_query(db, user).filter(
        LibraryEntry.sessions.any(
            or_(
                ReadingSession.started_on.between(first, last),
                ReadingSession.finished_on.between(first, last),
            )
        )
    )
    if type is not None:
        query = query.filter(MediaItem.type == type)

    events: list[schemas.JournalEntry] = []
    for entry in query.all():
        entry_summary = summary(entry)
        for s in entry.sessions:
            for kind, day in (("started", s.started_on), ("finished", s.finished_on)):
                if day and first <= day <= last and event in (None, kind):
                    events.append(
                        schemas.JournalEntry(
                            date=day, event=kind, session_id=s.id, entry=entry_summary
                        )
                    )
    # Newest first; on the same day a finish before a start, then newest session.
    events.sort(
        key=lambda e: (e.date, e.event == "finished", e.session_id), reverse=True
    )
    return events
