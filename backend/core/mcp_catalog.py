"""What the MCP server offers: its tools, by app (see features.md "Auth", `/mcp`).

The single list both sides read: the auth app's token API takes the scopes a
token may hold from it, and its `/mcp` page shows it. The MCP server
(`core/mcp_server.py`) serves one tool per entry, each registered by its app's
`domains/<app>/mcp_tools.py` with `@mcp_tool(name)`, which refuses a name not
listed here; a test checks that both lists match.
"""

from dataclasses import dataclass
from typing import Literal

type Access = Literal["read", "write"]


@dataclass(frozen=True, slots=True, kw_only=True)
class McpTool:
    name: str
    app: str
    access: Access
    description: str
    # Reaches outside the user's data (a metadata source on the web).
    open_world: bool = False


TOOLS: tuple[McpTool, ...] = (
    McpTool(
        name="media_list_library",
        app="media",
        access="read",
        description=(
            "Your media library (books, films, series, webtoons), one page at "
            "a time: "
            "the total, then compact entries. Filter by shelf, type, status, "
            "owned, genre or text and sort, rather than paging through it all. "
            "For the next page, pass next_offset as offset (it is left out on "
            "the last page). Ratings are out of 10."
        ),
    ),
    McpTool(
        name="media_get_entry",
        app="media",
        access="read",
        description=(
            "One library entry in full: synopsis, notes, every reading or "
            "watching session, series or webtoon progress, rating (out of 10)."
        ),
    ),
    McpTool(
        name="media_list_genres",
        app="media",
        access="read",
        description="The genres in your library, or in one shelf.",
    ),
    McpTool(
        name="media_list_series",
        app="media",
        access="read",
        description=("Your book series: how many volumes you have, read and own."),
    ),
    McpTool(
        name="media_get_series",
        app="media",
        access="read",
        description="One book series and its volumes, in order.",
    ),
    McpTool(
        name="media_journal",
        app="media",
        access="read",
        description=(
            "What you started and finished in a month or a year, newest first, "
            "with the number of finishes per media type (each finish counts: a "
            "re-read counts twice). Events name the entry; media_get_entry "
            "gives the rest."
        ),
    ),
    McpTool(
        name="media_search_catalog",
        app="media",
        access="write",
        open_world=True,
        description=(
            "Search a catalog to add from: Google Books for books (by text, or "
            "by isbn; lang picks the edition language, page the next 20), TMDB "
            "for films and series, AniList for webtoons. Each result says "
            "whether it is already in your library (library_entry_id, "
            "library_status). Add one with media_add_from_search."
        ),
    ),
    McpTool(
        name="media_add_from_search",
        app="media",
        access="write",
        open_world=True,
        description=(
            "Add a media_search_catalog result to your library, by its type "
            "and external_id, with a status: want (default), in_progress "
            "(started today), done (finished today, or on an unknown date with "
            "undated) or dropped. Books can also be marked owned and filed in "
            "a book series (series_id from media_list_series, series_volume). "
            "Already in your library: the existing entry, unchanged, with "
            "created false."
        ),
    ),
)


def offered_access(app: str) -> set[Access]:
    """The access levels a token can ask for on `app`: those its tools need."""
    return {tool.access for tool in TOOLS if tool.app == app}
