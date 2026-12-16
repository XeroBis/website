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
            "List the entries of your media library, filtered by shelf, type, "
            "status, owned, genre or text, and sorted."
        ),
    ),
    McpTool(
        name="media_get_entry",
        app="media",
        access="read",
        description=(
            "One library entry in detail: reading sessions, progress, rating."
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
        description="Your book series and how many volumes you have.",
    ),
    McpTool(
        name="media_get_series",
        app="media",
        access="read",
        description="One book series and its volumes, in order.",
    ),
)


def offered_access(app: str) -> set[Access]:
    """The access levels a token can ask for on `app`: those its tools need."""
    return {tool.access for tool in TOOLS if tool.app == app}
