"""Media's MCP tools: the caller's library, read and changed (features.md
"Media").

Wrappers over `library.py` (reads) and `editing.py` (writes), so each tool
reads or changes exactly what the matching `/api/media/...` route does, and a
write the route refuses is a tool error with the route's message. Answers use the compact MCP models of `schemas`
(every list inside an object, null fields left out), and the library comes in
pages: the routes' shapes are built for the UI and a whole library of them is
too much for a model to read. Registered on the site's MCP server by importing
this module (`app.py`); names and descriptions come from `core/mcp_catalog.py`.
"""

from collections.abc import Container, Iterator, Sequence
from contextlib import contextmanager
from datetime import date
from typing import Annotated, Literal

from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import Field, ValidationError

from core.mcp_server import mcp_tool, tool_user
from domains.media import editing, library, rules, schemas, sources
from domains.media.models import EntryStatus, MediaType

APP = "media"
PAGE_SIZE = 25
MAX_PAGE_SIZE = 100


def brief(entry: schemas.EntrySummary) -> schemas.EntryBrief:
    item = entry.item
    return schemas.EntryBrief(
        id=entry.id,
        type=item.type,
        title=item.title,
        title_fr=item.title_fr,
        original_title=item.original_title,
        year=item.year,
        creators=item.creators,
        genres=item.genres,
        status=entry.status,
        rating=entry.rating,
        owned=entry.owned if item.type == MediaType.book else None,
        series_id=entry.series_id,
        series_name=entry.series_name,
        series_volume=entry.series_volume,
        current_season=entry.current_season,
        current_episode=entry.current_episode,
        current_chapter=entry.current_chapter,
        progress=entry.progress,
        added_on=entry.added_at.date(),
        last_finished_on=entry.last_finished_on,
    )


def changed(entry: schemas.EntryDetail) -> schemas.EntryChanged:
    """What a write tool answers: the entry without its synopses."""
    item = entry.item
    return schemas.EntryChanged(
        **brief(entry).model_dump(),
        runtime_minutes=item.runtime_minutes,
        isbn=item.isbn,
        season_episode_counts=item.season_episode_counts,
        chapter_count=item.chapter_count,
        notes=entry.notes,
        sessions=[
            schemas.SessionBrief(
                id=s.id,
                started_on=s.started_on,
                finished_on=s.finished_on,
                undated=s.undated or None,
            )
            for s in entry.sessions
        ],
    )


def full(entry: schemas.EntryDetail) -> schemas.EntryFull:
    item = entry.item
    return schemas.EntryFull(
        **changed(entry).model_dump(),
        synopsis=item.synopsis,
        synopsis_fr=item.synopsis_fr,
    )


def _ref(entry: schemas.EntrySummary) -> schemas.EntryRef:
    item = entry.item
    return schemas.EntryRef(
        id=entry.id, type=item.type, title=item.title, rating=entry.rating
    )


def _series_brief(series: schemas.SeriesOut) -> dict:
    return dict(
        id=series.id,
        name=series.name,
        volumes=series.volumes,
        read=series.read,
        owned=series.owned,
    )


@mcp_tool("media_list_library")
def media_list_library(
    ctx: Context,
    shelf: Annotated[
        schemas.Shelf | None,
        Field(
            description="books (books only), videos (films and series) " "or webtoons"
        ),
    ] = None,
    type: Annotated[MediaType | None, Field(description="One media type")] = None,
    status: Annotated[
        EntryStatus | None,
        Field(
            description="want (to read or watch), in_progress (reading or "
            "watching), done or dropped"
        ),
    ] = None,
    owned: Annotated[
        bool | None, Field(description="Only owned (true) or not owned (false) books")
    ] = None,
    genre: Annotated[
        str | None, Field(description="Exact genre, as media_list_genres gives it")
    ] = None,
    q: Annotated[
        str | None,
        Field(
            description="Text in the title (English or French), original "
            "title or creators"
        ),
    ] = None,
    sort: Annotated[
        schemas.LibrarySort,
        Field(
            description="added (newest first), title, year (newest first), "
            "rating (best first) or finished (last finished first)"
        ),
    ] = "added",
    limit: Annotated[
        int, Field(ge=1, le=MAX_PAGE_SIZE, description="Entries per page")
    ] = PAGE_SIZE,
    offset: Annotated[
        int, Field(ge=0, description="Entries to skip: next_offset of the last page")
    ] = 0,
) -> schemas.LibraryPage:
    with tool_user(ctx, APP) as (db, user):
        entries = library.list_library(
            db,
            user,
            shelf=shelf,
            type=type,
            status=status,
            owned=owned,
            genre=genre,
            q=q,
            sort=sort,
        )
    # Paged after the query: a personal library is a few hundred rows, and the
    # route's filters and sort stay the single source of truth.
    page = entries[offset : offset + limit]
    end = offset + len(page)
    return schemas.LibraryPage(
        total=len(entries),
        offset=offset,
        next_offset=end if end < len(entries) else None,
        entries=[brief(e) for e in page],
    )


@mcp_tool("media_get_entry")
def media_get_entry(
    ctx: Context,
    entry_id: Annotated[int, Field(description="The entry's id, from a list")],
) -> schemas.EntryFull:
    with tool_user(ctx, APP) as (db, user):
        try:
            return full(library.get_entry(db, user, entry_id))
        except library.NotFoundError as err:
            raise ToolError("No such entry in your library") from err


@mcp_tool("media_list_genres")
def media_list_genres(
    ctx: Context,
    shelf: Annotated[
        schemas.Shelf | None,
        Field(description="Only the books, the videos or the webtoons"),
    ] = None,
) -> schemas.GenreList:
    with tool_user(ctx, APP) as (db, user):
        genres = library.library_genres(db, user, shelf)
    return schemas.GenreList(total=len(genres), genres=genres)


@mcp_tool("media_list_series")
def media_list_series(ctx: Context) -> schemas.SeriesList:
    with tool_user(ctx, APP) as (db, user):
        series = [
            schemas.SeriesBrief(**_series_brief(s))
            for s in library.list_series(db, user)
        ]
    return schemas.SeriesList(total=len(series), series=series)


@mcp_tool("media_get_series")
def media_get_series(
    ctx: Context,
    series_id: Annotated[int, Field(description="The series' id, from a list")],
) -> schemas.SeriesWithEntries:
    with tool_user(ctx, APP) as (db, user):
        try:
            series = library.get_series(db, user, series_id)
        except library.NotFoundError as err:
            raise ToolError("No such series in your library") from err
    return schemas.SeriesWithEntries(
        **_series_brief(series), entries=[brief(e) for e in series.entries]
    )


@mcp_tool("media_journal")
def media_journal(
    ctx: Context,
    year: Annotated[int, Field(ge=1, le=9999, description="The year")],
    month: Annotated[
        int | None, Field(ge=1, le=12, description="One month (1–12), or the year")
    ] = None,
    type: Annotated[MediaType | None, Field(description="One media type")] = None,
    event: Annotated[
        schemas.JournalEvent | None,
        Field(description="Only starts or only finishes"),
    ] = None,
) -> schemas.JournalBrief:
    with tool_user(ctx, APP) as (db, user):
        events = library.journal(
            db, user, year=year, month=month, type=type, event=event
        )
    finished = {t: 0 for t in MediaType}
    for e in events:
        if e.event == "finished":
            finished[e.entry.item.type] += 1
    return schemas.JournalBrief(
        finished=finished,
        events=[
            schemas.JournalEventBrief(date=e.date, event=e.event, entry=_ref(e.entry))
            for e in events
        ],
    )


# ── writes ───────────────────────────────────────────────────────────────────

# `library.NotFoundError` messages, as the read tools word them.
_NOT_FOUND = {
    "Entry not found": "No such entry in your library",
    "Series not found": "No such series in your library",
    "Session not found": "No such session on this entry",
}


@contextmanager
def _tool_errors() -> Iterator[None]:
    """A refused write as a tool error, with the message the route gives."""
    try:
        yield
    except library.NotFoundError as err:
        raise ToolError(_NOT_FOUND.get(str(err), str(err))) from err
    except (
        rules.RuleError,
        editing.ConflictError,
        editing.InvalidError,
        sources.SourceError,
    ) as err:
        raise ToolError(str(err)) from err
    except ValidationError as err:
        # A body the route would answer 422: its messages, without pydantic's
        # "Value error, " prefix.
        messages = (e["msg"].removeprefix("Value error, ") for e in err.errors())
        raise ToolError("; ".join(messages)) from err


@mcp_tool("media_search_catalog")
def media_search_catalog(
    ctx: Context,
    type: Annotated[MediaType, Field(description="What to search for")],
    q: Annotated[
        str | None,
        Field(
            min_length=1,
            max_length=200,
            description="Books: words from the title, author or text. Films, "
            "series and webtoons: the title only (no director, year or cast)",
        ),
    ] = None,
    isbn: Annotated[
        str | None,
        Field(max_length=30, description="Books only: an ISBN-10 or 13, instead of q"),
    ] = None,
    page: Annotated[
        int, Field(ge=1, le=100, description="Books only: the next 20 results")
    ] = 1,
    lang: Annotated[
        Literal["en", "fr"] | None,
        Field(description="Books only: edition language (default: yours)"),
    ] = None,
) -> schemas.SearchHits:
    with tool_user(ctx, APP, "write") as (db, user), _tool_errors():
        hits = editing.search(db, user, type=type, q=q, isbn=isbn, page=page, lang=lang)
    results = [
        schemas.SearchHit(
            type=h.type,
            external_id=h.external_id,
            title=h.title,
            year=h.year,
            creators=h.creators,
            publisher=h.publisher,
            language=h.language,
            isbn=h.isbn,
            library_entry_id=h.library_entry_id,
            library_status=h.library_status,
        )
        for h in hits
    ]
    return schemas.SearchHits(results=results)


@mcp_tool("media_add_from_search")
def media_add_from_search(
    ctx: Context,
    type: Annotated[MediaType, Field(description="The result's type")],
    external_id: Annotated[
        str,
        Field(min_length=1, max_length=200, description="The result's external_id"),
    ],
    status: Annotated[
        EntryStatus,
        Field(
            description="want (to read or watch), in_progress (started today), "
            "done (finished today) or dropped"
        ),
    ] = EntryStatus.want,
    undated: Annotated[
        bool, Field(description="With status done: finished on an unknown date")
    ] = False,
    owned: Annotated[bool, Field(description="Books only: you own it")] = False,
    series_id: Annotated[
        int | None, Field(description="Books only: a series from media_list_series")
    ] = None,
    series_volume: Annotated[
        int | None,
        Field(ge=0, le=9999, description="Books only: its volume in the series"),
    ] = None,
) -> schemas.AddedEntry:
    with tool_user(ctx, APP, "write") as (db, user), _tool_errors():
        body = schemas.AddFromSearch(
            # The type decides the source: no wrong pair to send.
            source=sources.source_for(type),
            type=type,
            external_id=external_id,
            status=status,
            undated=undated,
            owned=owned,
            series_id=series_id,
            series_volume=series_volume,
        )
        entry, created = editing.add_from_search(db, user, body)
    return schemas.AddedEntry(created=created, entry=changed(entry))


def _refuse_both(given: Container[str], fields: Sequence[str], clear: str) -> None:
    """A value and a clear for the same field: a contradiction, not a choice
    to make for the caller."""
    if any(f in given for f in fields):
        raise ToolError(f"Give {clear} or clear it, not both")


def _refuse_finish_and_undated(finished_on: date | None, undated: bool) -> None:
    if finished_on is not None and undated:
        raise ToolError("Give finished_on or undated, not both")


type Clearable = Literal["rating", "notes", "series", "series_volume"]


@mcp_tool("media_update_entry")
def media_update_entry(
    ctx: Context,
    entry_id: Annotated[int, Field(description="The entry's id, from a list")],
    rating: Annotated[int | None, Field(ge=1, le=10, description="Out of 10")] = None,
    notes: Annotated[str | None, Field(max_length=10000)] = None,
    owned: Annotated[bool | None, Field(description="Books only")] = None,
    current_season: Annotated[int | None, Field(ge=1, le=999)] = None,
    current_episode: Annotated[int | None, Field(ge=0, le=9999)] = None,
    current_chapter: Annotated[
        int | None, Field(ge=0, le=9999, description="Webtoons: last chapter read")
    ] = None,
    series_id: Annotated[int | None, Field(description="Books only")] = None,
    series_volume: Annotated[int | None, Field(ge=0, le=9999)] = None,
    clear: Annotated[
        list[Clearable] | None, Field(description="Fields to empty")
    ] = None,
) -> schemas.EntryChanged:
    given = {
        "rating": rating,
        "notes": notes,
        "owned": owned,
        "current_season": current_season,
        "current_episode": current_episode,
        "current_chapter": current_chapter,
        "series_id": series_id,
        "series_volume": series_volume,
    }
    changes = {k: v for k, v in given.items() if v is not None}
    provided = set(changes)
    for field in clear or ():
        fields = ("series_id", "series_volume") if field == "series" else (field,)
        _refuse_both(provided, fields, field)
        changes.update(dict.fromkeys(fields))
    with tool_user(ctx, APP, "write") as (db, user), _tool_errors():
        body = schemas.EntryUpdate(**changes)
        return changed(editing.update_entry(db, user, entry_id, body))


@mcp_tool("media_entry_action")
def media_entry_action(
    ctx: Context,
    entry_id: Annotated[int, Field(description="The entry's id, from a list")],
    action: Literal["start", "finish", "drop", "next_episode", "next_chapter"],
    undated: Annotated[
        bool, Field(description="finish only: on an unknown date")
    ] = False,
) -> schemas.EntryChanged:
    with tool_user(ctx, APP, "write") as (db, user), _tool_errors():
        if action == "finish":
            return changed(editing.finish(db, user, entry_id, undated))
        act = {
            "start": editing.start,
            "drop": editing.drop,
            "next_episode": editing.next_episode,
            "next_chapter": editing.next_chapter,
        }[action]
        return changed(act(db, user, entry_id))


@mcp_tool("media_add_session")
def media_add_session(
    ctx: Context,
    entry_id: Annotated[int, Field(description="The entry's id, from a list")],
    started_on: date | None = None,
    finished_on: date | None = None,
    undated: Annotated[bool, Field(description="Finished on an unknown date")] = False,
) -> schemas.EntryChanged:
    _refuse_finish_and_undated(finished_on, undated)
    with tool_user(ctx, APP, "write") as (db, user), _tool_errors():
        body = schemas.SessionIn(
            started_on=started_on, finished_on=finished_on, undated=undated
        )
        return changed(editing.add_session(db, user, entry_id, body))


type SessionDate = Literal["started_on", "finished_on"]


@mcp_tool("media_update_session")
def media_update_session(
    ctx: Context,
    entry_id: Annotated[int, Field(description="The entry's id, from a list")],
    session_id: Annotated[int, Field(description="From media_get_entry")],
    started_on: date | None = None,
    finished_on: date | None = None,
    undated: Annotated[
        bool, Field(description="True: finished on an unknown date")
    ] = False,
    clear: Annotated[
        list[SessionDate] | None,
        Field(description="Dates to make unknown; finished_on reopens it"),
    ] = None,
) -> schemas.EntryChanged:
    # Partial, unlike the route's full replace: a date left out must not be
    # erased, and a finished read must not reopen unless asked to.
    _refuse_finish_and_undated(finished_on, undated)
    # undated sets the finish too (to unknown).
    given = {"started_on"} if started_on else set()
    if finished_on or undated:
        given.add("finished_on")
    for field in clear or ():
        _refuse_both(given, (field,), field)
    with tool_user(ctx, APP, "write") as (db, user), _tool_errors():
        sessions = library.get_entry(db, user, entry_id).sessions
        current = next((s for s in sessions if s.id == session_id), None)
        if current is None:
            raise library.NotFoundError("Session not found")
        dates = {
            "started_on": started_on or current.started_on,
            "finished_on": finished_on or current.finished_on,
            "undated": current.undated,
        }
        if finished_on is not None:
            dates["undated"] = False
        if undated:
            dates["finished_on"], dates["undated"] = None, True
        for field in clear or ():
            dates[field] = None
            if field == "finished_on":
                dates["undated"] = False
        body = schemas.SessionIn(**dates)
        return changed(editing.update_session(db, user, entry_id, session_id, body))


@mcp_tool("media_create_series")
def media_create_series(
    ctx: Context, name: Annotated[str, Field(min_length=1, max_length=200)]
) -> schemas.SeriesBrief:
    with tool_user(ctx, APP, "write") as (db, user), _tool_errors():
        series = editing.create_series(db, user, schemas.SeriesIn(name=name))
    return schemas.SeriesBrief(**_series_brief(series))


@mcp_tool("media_rename_series")
def media_rename_series(
    ctx: Context,
    series_id: Annotated[int, Field(description="From media_list_series")],
    name: Annotated[str, Field(min_length=1, max_length=200)],
) -> schemas.SeriesWithEntries:
    with tool_user(ctx, APP, "write") as (db, user), _tool_errors():
        series = editing.rename_series(db, user, series_id, schemas.SeriesIn(name=name))
    return schemas.SeriesWithEntries(
        **_series_brief(series), entries=[brief(e) for e in series.entries]
    )


@mcp_tool("media_edit_book_details")
def media_edit_book_details(
    ctx: Context,
    entry_id: Annotated[int, Field(description="The book's entry id")],
    title: Annotated[str | None, Field(max_length=500)] = None,
    creators: Annotated[str | None, Field(max_length=500)] = None,
    year: Annotated[int | None, Field(ge=0, le=9999)] = None,
    isbn: Annotated[str | None, Field(max_length=30)] = None,
    genres: Annotated[list[str] | None, Field(max_length=20)] = None,
    synopsis: Annotated[str | None, Field(max_length=10000)] = None,
) -> schemas.EntryChanged:
    given = dict(
        title=title,
        creators=creators,
        year=year,
        isbn=isbn,
        genres=genres,
        synopsis=synopsis,
    )
    with tool_user(ctx, APP, "write") as (db, user), _tool_errors():
        item = library.get_entry(db, user, entry_id).item
        current = {k: getattr(item, k) for k in given}
        body = schemas.BookDetailsIn(
            **current | {k: v for k, v in given.items() if v is not None}
        )
        return changed(editing.edit_book_details(db, user, entry_id, body))
