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
)


def offered_access(app: str) -> set[Access]:
    """The access levels a token can ask for on `app`: those its tools need."""
    return {tool.access for tool in TOOLS if tool.app == app}
