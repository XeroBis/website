"""Media's MCP tools: read-only views of the caller's library (features.md "Media").

Wrappers over `library.py`, so each tool reads exactly what the matching
`/api/media/...` route reads. Answers use the compact MCP models of `schemas`
(every list inside an object, null fields left out), and the library comes in
pages: the routes' shapes are built for the UI and a whole library of them is
too much for a model to read. Registered on the site's MCP server by importing
this module (`app.py`); names and descriptions come from `core/mcp_catalog.py`.
"""

from typing import Annotated

from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import Field

from core.mcp_server import mcp_tool, tool_user
from domains.media import library, schemas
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
        owned=entry.owned,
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


def full(entry: schemas.EntryDetail) -> schemas.EntryFull:
    item = entry.item
    return schemas.EntryFull(
        **brief(entry).model_dump(),
        synopsis=item.synopsis,
        synopsis_fr=item.synopsis_fr,
        runtime_minutes=item.runtime_minutes,
        isbn=item.isbn,
        season_episode_counts=item.season_episode_counts,
        chapter_count=item.chapter_count,
        notes=entry.notes,
        sessions=[
            schemas.SessionBrief(
                started_on=s.started_on, finished_on=s.finished_on, undated=s.undated
            )
            for s in entry.sessions
        ],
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
