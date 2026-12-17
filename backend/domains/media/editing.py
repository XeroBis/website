"""The write side of a user's media library: search and add, edits, status
actions, sessions and book series (see features.md "Media").

Like `library.py`, every function takes `(db, user, …)`, commits its change
and returns the API schemas, so the REST routes and the MCP tools apply the
same rules. Nothing here depends on FastAPI: a refusal is a domain error the
caller translates (the router: `NotFoundError` 404, `RuleError` and
`ConflictError` 409, `InvalidError` 422, `sources.SourceError` 502).
"""

import logging
from datetime import date

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.models import User
from domains.media import catalog, library, rules, schemas, sources
from domains.media.library import NotFoundError
from domains.media.models import (
    BookSeries,
    Cover,
    EntryStatus,
    LibraryEntry,
    MediaItem,
    MediaSource,
    MediaType,
    ReadingSession,
)

logger = logging.getLogger(__name__)


class InvalidError(ValueError):
    """A change the entry's type or the request itself doesn't allow."""


class ConflictError(Exception):
    """A change that clashes with what the library already holds."""


SEARCH_OPTIONS_BOOKS_ONLY = "Only book searches have pages, a language and an ISBN"
SEASON_SERIES_ONLY = "Season and episode are for series only"
CHAPTER_WEBTOONS_ONLY = "The chapter is for webtoons only"
DETAILS_BOOKS_ONLY = "Only a book's details can be edited"
OPEN_SESSION_EXISTS = "This entry already has an open session"
SERIES_NAME_TAKEN = "You already have a series with that name"


def _commit_detail(db: Session, entry: LibraryEntry) -> schemas.EntryDetail:
    db.commit()
    db.refresh(entry)
    return library.detail(entry)


# ── search & add ─────────────────────────────────────────────────────────────


def search(
    db: Session,
    user: User,
    *,
    type: MediaType,
    q: str | None = None,
    isbn: str | None = None,
    page: int = 1,
    lang: str | None = None,
) -> list[schemas.SearchResult]:
    """`page` > 1 (the next 20 Google Books results) is for books only.
    Webtoons come from AniList.
    `lang` picks the books' edition language (default: the user's); films and
    series always use the user's language. `isbn` (books) overrides `q` and
    `lang`. Each hit says whether it is already in the library."""
    if type != MediaType.book and (page > 1 or lang is not None or isbn is not None):
        raise InvalidError(SEARCH_OPTIONS_BOOKS_ONLY)
    normalized_isbn = None
    if isbn is not None:
        normalized_isbn = sources.normalize_isbn(isbn)
        if normalized_isbn is None:
            raise InvalidError("Not a valid ISBN")
    elif q is None or not q.strip():
        raise InvalidError("Search text or ISBN required")
    language = lang or sources.language(user.language)
    # Not held while the source answers (see _item_from_source).
    db.close()
    hits = sources.search(type, (q or "").strip(), language, page, normalized_isbn)

    source = sources.source_for(type)
    in_library = {
        row.external_id: row
        for row in db.query(
            MediaItem.external_id,
            LibraryEntry.id,
            LibraryEntry.status,
            LibraryEntry.owned,
            LibraryEntry.series_id,
        )
        .join(LibraryEntry, LibraryEntry.media_item_id == MediaItem.id)
        .filter(
            LibraryEntry.user_id == user.id,
            MediaItem.source == source,
            MediaItem.external_id.in_([h.external_id for h in hits]),
        )
        .all()
    }
    results = []
    for h in hits:
        row = in_library.get(h.external_id)
        results.append(
            schemas.SearchResult(
                **vars(h),
                library_entry_id=row.id if row else None,
                library_status=row.status if row else None,
                library_owned=row.owned if row else None,
                library_series_id=row.series_id if row else None,
            )
        )
    return results


def _create_entry(
    db: Session, user: User, item: MediaItem, options: schemas._AddOptions
) -> LibraryEntry:
    series = (
        library.find_series(db, user, options.series_id)
        if options.series_id is not None
        else None
    )
    entry = LibraryEntry(
        user_id=user.id,
        media_item=item,
        status=EntryStatus.want,
        owned=options.owned,
        series=series,
        series_volume=options.series_volume,
        sessions=[],
    )
    rules.apply_initial_status(entry, options.status, date.today(), options.undated)
    db.add(entry)
    return entry


def _item_from_source(
    db: Session, user: User, body: schemas.AddFromSearch
) -> MediaItem:
    """The catalog row for a search result, created (with its cover) if new."""
    existing = (
        db.query(MediaItem)
        .filter(
            MediaItem.source == body.source, MediaItem.external_id == body.external_id
        )
        .first()
    )
    if existing is not None:
        return existing

    # The source calls can take seconds each: release the pooled connection
    # first (`user` stays readable, detached), and only write afterwards.
    db.close()
    details = sources.details(body.source, body.type, body.external_id)
    cover = sources.download_cover(details.cover_url) if details.cover_url else None

    item = MediaItem(
        type=body.type,
        source=body.source,
        external_id=body.external_id,
        created_by_user_id=user.id,
    )
    catalog.apply_details(item, details)
    try:
        with db.begin_nested():
            db.add(item)
    except IntegrityError:
        # Someone added the same item concurrently: reuse theirs.
        return (
            db.query(MediaItem)
            .filter(
                MediaItem.source == body.source,
                MediaItem.external_id == body.external_id,
            )
            .one()
        )

    if cover is not None:
        db.add(Cover(media_item_id=item.id, content_type=cover[0], data=cover[1]))
    elif details.cover_url:
        logger.info("No cover stored for %s %s", body.source, body.external_id)
    return item


def add_from_search(
    db: Session, user: User, body: schemas.AddFromSearch
) -> tuple[schemas.EntryDetail, bool]:
    """The new entry and True, or the existing one and False if the item is
    already in the library."""
    if body.series_id is not None:
        library.find_series(db, user, body.series_id)  # before any slow source call
    item = _item_from_source(db, user, body)
    existing = (
        library.entries_query(db, user)
        .filter(LibraryEntry.media_item_id == item.id)
        .first()
    )
    if existing is not None:
        return library.detail(existing), False
    entry = _create_entry(db, user, item, body)
    return _commit_detail(db, entry), True


def add_manual(db: Session, user: User, body: schemas.AddManual) -> schemas.EntryDetail:
    item = MediaItem(
        type=body.type,
        title=body.title,
        year=body.year,
        creators=(body.creators or "").strip() or None,
        genres=list(dict.fromkeys(body.genres)),
        source=MediaSource.manual,
        external_id=None,
        created_by_user_id=user.id,
    )
    db.add(item)
    entry = _create_entry(db, user, item, body)
    return _commit_detail(db, entry)


# ── entries ──────────────────────────────────────────────────────────────────


def update_entry(
    db: Session, user: User, entry_id: int, body: schemas.EntryUpdate
) -> schemas.EntryDetail:
    """Applies only the fields set in `body`."""
    entry = library.find_entry(db, user, entry_id)
    changes = body.model_dump(exclude_unset=True)
    media_type = entry.media_item.type
    if {"current_season", "current_episode"} & changes.keys():
        if media_type != MediaType.series:
            raise InvalidError(SEASON_SERIES_ONLY)
        season = changes.get("current_season") or entry.current_season or 1
        episode = changes.get("current_episode", entry.current_episode) or 0
        count = rules.episodes_in_season(entry, season)
        if count is not None and episode > count:
            raise InvalidError(f"Season {season} has {count} episodes")
    if "current_chapter" in changes and media_type != MediaType.webtoon:
        raise InvalidError(CHAPTER_WEBTOONS_ONLY)
    book = media_type == MediaType.book
    if "owned" in changes:
        changes["owned"] = bool(changes["owned"])
        if changes["owned"] and not book:
            raise InvalidError(schemas.OWNED_BOOKS_ONLY)
    if {"series_id", "series_volume"} & changes.keys():
        if not book and (changes.get("series_id") or changes.get("series_volume")):
            raise InvalidError(schemas.SERIES_BOOKS_ONLY)
        if changes.get("series_id") is not None:
            library.find_series(db, user, changes["series_id"])
    if "notes" in changes:
        changes["notes"] = (changes["notes"] or "").strip() or None
    for field, value in changes.items():
        setattr(entry, field, value)
    return _commit_detail(db, entry)


def edit_book_details(
    db: Session, user: User, entry_id: int, body: schemas.BookDetailsIn
) -> schemas.EntryDetail:
    """Edits the book's shared catalog row, for everyone who has it."""
    entry = library.find_entry(db, user, entry_id)
    item = entry.media_item
    if item.type != MediaType.book:
        raise InvalidError(DETAILS_BOOKS_ONLY)
    for field, value in body.model_dump().items():
        setattr(item, field, value)
    return _commit_detail(db, entry)


def delete_entry(db: Session, user: User, entry_id: int) -> None:
    """Deletes the entry and its sessions; the catalog item stays."""
    db.delete(library.find_entry(db, user, entry_id))
    db.commit()


# ── status actions (a refused one raises rules.RuleError) ────────────────────


def start(db: Session, user: User, entry_id: int) -> schemas.EntryDetail:
    entry = library.find_entry(db, user, entry_id)
    rules.start(entry, date.today())
    return _commit_detail(db, entry)


def finish(
    db: Session, user: User, entry_id: int, undated: bool = False
) -> schemas.EntryDetail:
    """`undated`: finished on an unknown date."""
    entry = library.find_entry(db, user, entry_id)
    rules.finish(entry, date.today(), undated)
    return _commit_detail(db, entry)


def drop(db: Session, user: User, entry_id: int) -> schemas.EntryDetail:
    entry = library.find_entry(db, user, entry_id)
    rules.drop(entry)
    return _commit_detail(db, entry)


def next_episode(db: Session, user: User, entry_id: int) -> schemas.EntryDetail:
    entry = library.find_entry(db, user, entry_id)
    rules.next_episode(entry)
    return _commit_detail(db, entry)


def next_chapter(db: Session, user: User, entry_id: int) -> schemas.EntryDetail:
    entry = library.find_entry(db, user, entry_id)
    rules.next_chapter(entry)
    return _commit_detail(db, entry)


# ── sessions ─────────────────────────────────────────────────────────────────


def _check_single_open(
    entry: LibraryEntry, body: schemas.SessionIn, editing_id: int | None = None
) -> None:
    if body.finished_on is not None or body.undated:
        return
    other_open = [
        s
        for s in entry.sessions
        if s.finished_on is None and not s.undated and s.id != editing_id
    ]
    if other_open:
        raise ConflictError(OPEN_SESSION_EXISTS)


def _find_session(entry: LibraryEntry, session_id: int) -> ReadingSession:
    session = next((s for s in entry.sessions if s.id == session_id), None)
    if session is None:
        raise NotFoundError("Session not found")
    return session


def add_session(
    db: Session, user: User, entry_id: int, body: schemas.SessionIn
) -> schemas.EntryDetail:
    entry = library.find_entry(db, user, entry_id)
    _check_single_open(entry, body)
    entry.sessions.append(
        ReadingSession(
            started_on=body.started_on,
            finished_on=body.finished_on,
            undated=body.undated,
        )
    )
    return _commit_detail(db, entry)


def update_session(
    db: Session, user: User, entry_id: int, session_id: int, body: schemas.SessionIn
) -> schemas.EntryDetail:
    entry = library.find_entry(db, user, entry_id)
    session = _find_session(entry, session_id)
    _check_single_open(entry, body, editing_id=session.id)
    session.started_on, session.finished_on = body.started_on, body.finished_on
    session.undated = body.undated
    return _commit_detail(db, entry)


def delete_session(
    db: Session, user: User, entry_id: int, session_id: int
) -> schemas.EntryDetail:
    entry = library.find_entry(db, user, entry_id)
    entry.sessions.remove(_find_session(entry, session_id))
    return _commit_detail(db, entry)


# ── book series ──────────────────────────────────────────────────────────────


def _save_series(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ConflictError(SERIES_NAME_TAKEN) from exc


def create_series(db: Session, user: User, body: schemas.SeriesIn) -> schemas.SeriesOut:
    series = BookSeries(user_id=user.id, name=body.name)
    db.add(series)
    _save_series(db)
    return library.series_out(series, [])


def rename_series(
    db: Session, user: User, series_id: int, body: schemas.SeriesIn
) -> schemas.SeriesDetail:
    series = library.find_series(db, user, series_id)
    series.name = body.name
    _save_series(db)
    return library.series_detail(db, user, series)


def delete_series(db: Session, user: User, series_id: int) -> None:
    """The volumes stay in the library, outside any series."""
    db.delete(library.find_series(db, user, series_id))
    db.commit()
