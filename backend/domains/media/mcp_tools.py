"""Media's MCP tools: read-only views of the caller's library (features.md "Media").

Thin wrappers over `library.py`, so each tool answers exactly what the matching
`/api/media/...` route answers. Registered on the site's MCP server by
importing this module (`app.py`); names and descriptions come from
`core/mcp_catalog.py`.
"""

from typing import Annotated

from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import Field

from core.mcp_server import mcp_tool, tool_user
from domains.media import library, schemas
from domains.media.models import EntryStatus, MediaType

APP = "media"


@mcp_tool("media_list_library")
def media_list_library(
    ctx: Context,
    shelf: Annotated[
        schemas.Shelf | None,
        Field(description="books (books only) or videos (films and series)"),
    ] = None,
    type: Annotated[MediaType | None, Field(description="One media type")] = None,
    status: Annotated[
        EntryStatus | None,
        Field(description="want (to read/watch), in_progress, done or dropped"),
    ] = None,
    owned: Annotated[
        bool | None, Field(description="Only owned (true) or not owned (false) books")
    ] = None,
    genre: Annotated[
        str | None, Field(description="Exact genre, as media_list_genres gives it")
    ] = None,
    q: Annotated[
        str | None,
        Field(description="Text in the title, original title or creators"),
    ] = None,
    sort: Annotated[
        schemas.LibrarySort,
        Field(description="added (newest first), title, year, rating or finished"),
    ] = "added",
) -> list[schemas.EntrySummary]:
    with tool_user(ctx, APP) as (db, user):
        return library.list_library(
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


@mcp_tool("media_get_entry")
def media_get_entry(
    ctx: Context,
    entry_id: Annotated[int, Field(description="The entry's id, from a list")],
) -> schemas.EntryDetail:
    with tool_user(ctx, APP) as (db, user):
        try:
            return library.get_entry(db, user, entry_id)
        except library.NotFoundError as err:
            raise ToolError("No such entry in your library") from err


@mcp_tool("media_list_genres")
def media_list_genres(
    ctx: Context,
    shelf: Annotated[
        schemas.Shelf | None, Field(description="Only the books or the videos")
    ] = None,
) -> list[str]:
    with tool_user(ctx, APP) as (db, user):
        return library.library_genres(db, user, shelf)


@mcp_tool("media_list_series")
def media_list_series(ctx: Context) -> list[schemas.SeriesOut]:
    with tool_user(ctx, APP) as (db, user):
        return library.list_series(db, user)


@mcp_tool("media_get_series")
def media_get_series(
    ctx: Context,
    series_id: Annotated[int, Field(description="The series' id, from a list")],
) -> schemas.SeriesDetail:
    with tool_user(ctx, APP) as (db, user):
        try:
            return library.get_series(db, user, series_id)
        except library.NotFoundError as err:
            raise ToolError("No such series in your library") from err
