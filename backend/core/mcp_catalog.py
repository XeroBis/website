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
            "for films and series, AniList for webtoons. TMDB and AniList "
            "match titles only (original and alternative titles too): search "
            '"Paprika", not "Paprika Satoshi Kon"; check the year and '
            "creators in the results to pick the right one. Each result says "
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
    McpTool(
        name="media_update_entry",
        app="media",
        access="write",
        description=(
            "Change an entry: rating (1–10), notes, owned (books), "
            "current_season and current_episode (series), current_chapter "
            "(webtoons), or file a book in a series (series_id from "
            "media_list_series, series_volume). Only the arguments given "
            "change; clear lists what to empty: rating, notes, series (takes "
            "the book out of its series) or series_volume, never together "
            "with a value for the same field. An episode can't go past its "
            "season's known count."
        ),
    ),
    McpTool(
        name="media_entry_action",
        app="media",
        access="write",
        description=(
            "Move an entry on: start (also resumes a dropped one, or starts a "
            "new read or watch of a done one, from today), finish (today, or "
            "on an unknown date with undated), drop, next_episode (series: +1, "
            "rolling to the next season) or next_chapter (webtoons: +1). "
            "Refused when it doesn't apply, with the reason."
        ),
    ),
    McpTool(
        name="media_add_session",
        app="media",
        access="write",
        description=(
            "Record a past or current read or watch of an entry, with its "
            "start and finish dates (either may be unknown; undated: finished "
            "on an unknown date). An entry has at most one open session (no "
            "finish). It doesn't change the entry's status: use "
            "media_entry_action for that."
        ),
    ),
    McpTool(
        name="media_update_session",
        app="media",
        access="write",
        description=(
            "Change the dates of one read or watch of an entry (session ids "
            "come from media_get_entry). Only the dates given change: "
            "finished_on sets the finish, undated marks it finished on an "
            "unknown date, and clear makes a date unknown. Clearing "
            "finished_on reopens the read; nothing else does. It doesn't "
            "change the entry's status: use media_entry_action for that."
        ),
    ),
    McpTool(
        name="media_create_series",
        app="media",
        access="write",
        description=(
            "Create a book series (names are unique in your library). File "
            "books in it with media_update_entry."
        ),
    ),
    McpTool(
        name="media_rename_series",
        app="media",
        access="write",
        description="Rename one of your book series.",
    ),
    McpTool(
        name="media_edit_book_details",
        app="media",
        access="write",
        description=(
            "Correct a book's details: title, creators, year, isbn, genres, "
            "synopsis. Only the arguments given change; an empty text clears "
            "it. The book's details are shared with everyone who has it."
        ),
    ),
    McpTool(
        name="cards_search_catalog",
        app="cards",
        access="read",
        description=(
            "Search every Pokémon card of the catalog, owned or not, one page "
            "at a time: by name (English or French), set code, number, rarity, "
            "print or supertype. Each result has its prints and, when you own "
            "it, the copies owned per print. For the next page, pass next_page "
            "as page (it is left out on the last page). Ids are catalog ids."
        ),
    ),
    McpTool(
        name="cards_get_card",
        app="cards",
        access="read",
        description=(
            "One catalog card: its set, series, prints, and your copies: in "
            "all, per print, in decks per print and available (outside decks)."
        ),
    ),
    McpTool(
        name="cards_search_collection",
        app="cards",
        access="read",
        description=(
            "Your card collection, one page at a time, with the catalog "
            "search's filters plus availability: each card with its copies per "
            "print, in decks per print and available. Totals count copies of "
            "every matching card and of the whole collection."
        ),
    ),
    McpTool(
        name="cards_list_sets",
        app="cards",
        access="read",
        description=(
            "Every set to complete, newest first, with your completion: owned "
            "and total selected prints, and the percent. By default the "
            "selection is the normal numbering (Common to Double Rare; rarity "
            "changes it) in the standard print, as cards_set_missing. Each "
            "print counts on its own: pass prints (e.g. standard and reverse) "
            "to add them up, or every_print for all of them. Cards on purchase lists not received yet count as "
            "owned unless include_incoming is false. Promos, energies and World "
            "Championships sets aren't listed."
        ),
    ),
    McpTool(
        name="cards_set_missing",
        app="cards",
        access="read",
        description=(
            "The cards of one or more sets you own no copy of in the standard "
            "print, by set, then number. Each print is checked on its own: "
            "pass prints (e.g. standard and reverse) to list what's missing in "
            "each of them. By default only the normal numbering (Common to "
            "Double Rare; rarity changes it), as cards_list_sets. Cards on "
            "purchase lists not received yet count as owned unless "
            "include_incoming is false. Paged like the searches."
        ),
    ),
    McpTool(
        name="cards_collection_history",
        app="cards",
        access="read",
        description=(
            "Every change to your collection, newest first: the card, print, "
            "action (added, increased, decreased, removed), source (manual, "
            "purchase, sale, import) and the quantities before and after (0: "
            "none owned). "
            "Search by card name; paged like the searches."
        ),
    ),
    McpTool(
        name="cards_list_filters",
        app="cards",
        access="read",
        description=(
            "The values the cards tools filter on: series, rarities, prints "
            "and supertypes, as the catalog spells them. The prints list is "
            "long: always pass kind to get only the list you need."
        ),
    ),
)


def offered_access(app: str) -> set[Access]:
    """The access levels a token can ask for on `app`: those its tools need."""
    return {tool.access for tool in TOOLS if tool.app == app}
