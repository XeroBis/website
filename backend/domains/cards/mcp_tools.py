"""Cards' MCP tools: the catalog, the caller's collection, sets and history,
read only (features.md "Cards", "MCP tools").

Wrappers over `catalog.py` and `collection.py`, so each tool answers what the
matching `/api/cards/...` route does (same filters, order and completion
rules), for the token's owner only. Answers use the compact MCP models of
`schemas`: English names with the French ones beside them (the routes give
one name, in the account's language), no image paths, null fields left out.
Registered on the site's MCP server by importing this module (`app.py`);
names and descriptions come from `core/mcp_catalog.py`.
"""

from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from typing import Annotated, Literal

from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from core.mcp_server import mcp_tool, tool_user
from domains.cards import catalog, collection
from domains.cards import models as m
from domains.cards import schemas as s
from domains.cards.refresh.source import ENERGIES_SERIES, WORLD_CHAMPIONSHIPS_SERIES
from domains.cards.variant_order import variant_sort_key

APP = "cards"
PAGE_SIZE = 25
MAX_PAGE_SIZE = 100
MAX_SETS = 10
# What the Sets page and a set page select at first: the cards up to Double
# Rare, the set's normal numbering (frontend `set-filter-defaults.util.ts`).
# The catalog's card_count includes the secret rares, so it can't be the cut.
SET_PAGE_RARITIES = ("Common", "Uncommon", "Rare", "Pikachu rare", "Double Rare")
# Left out of cards_list_sets: promos and energies have no set to complete,
# and World Championships decks are reprints.
UNLISTED_SERIES = (ENERGIES_SERIES, WORLD_CHAMPIONSHIPS_SERIES)
UNLISTED_SETS = ("SVP", "SVE", "MEP", "PRSWSH")

type Sort = Literal[
    "name_asc",
    "name_desc",
    "card_number_asc",
    "card_number_desc",
    "set_release_asc",
    "set_release_desc",
    "set_name_asc",
    "set_name_desc",
]

# Shared argument descriptions.
Page = Annotated[int, Field(ge=1, description="Page number: next_page of the last")]
PageSize = Annotated[int, Field(ge=1, le=MAX_PAGE_SIZE, description="Cards per page")]
Rarities = Annotated[
    list[str] | None,
    Field(description="Exact rarities, as cards_list_filters gives them"),
]
SetRarities = Annotated[
    list[str] | None,
    Field(
        description="Exact rarities, as cards_list_filters gives them "
        f"(default {', '.join(SET_PAGE_RARITIES)})"
    ),
]
IncludeIncoming = Annotated[
    bool,
    Field(description="Copies on purchase lists not received yet count as owned"),
]
NameLang = Annotated[
    Literal["en", "fr"],
    Field(
        description="The name name_asc and name_desc sort on: en, or fr (the "
        "English name when a card has no French one)"
    ),
]
ExcludeDecks = Annotated[
    bool,
    Field(description="Copies in decks don't count as owned (only spare copies)"),
]


@contextmanager
def _catalog_errors() -> Iterator[None]:
    try:
        yield
    except catalog.NotFoundError as err:
        what = str(err)
        if what == "Card":
            raise ToolError("No such card in the catalog") from err
        # "Set SV1, SV2": the unknown set codes.
        raise ToolError(f"Unknown set: {what.removeprefix('Set ')}") from err
    except catalog.InvalidError as err:
        raise ToolError(f"{err} (see cards_list_filters)") from err


def _next_page(page: int, page_size: int, total: int) -> int | None:
    return page + 1 if page * page_size < total else None


def _french(french: str | None, english: str) -> str | None:
    """The French name only when it says something the English one doesn't."""
    return french if french and french != english else None


def _brief_fields(card: m.CardCatalog) -> dict:
    return dict(
        id=card.id,
        name=card.name,
        name_fr=_french(card.display_name, card.name),
        set_code=card.set_code,
        set_name=card.set_name,
        set_name_fr=_french(card.set_name_fr, card.set_name),
        number=card.card_number,
        rarity=card.rarity,
        supertype=card.supertype,
        prints=sorted((v.variant_type for v in card.variants), key=variant_sort_key),
    )


def _catalog_rows(db: Session, ids: Iterable[int]) -> dict[int, m.CardCatalog]:
    """Catalog rows by id, with their prints, in one query (most are already
    in the session from the service's own query)."""
    return {
        card.id: card
        for card in db.scalars(
            select(m.CardCatalog)
            .where(m.CardCatalog.id.in_(set(ids)))
            .options(selectinload(m.CardCatalog.variants))
        )
    }


def _in_order(prints: dict[str, int]) -> dict[str, int]:
    return {v: prints[v] for v in sorted(prints, key=variant_sort_key)}


@mcp_tool("cards_search_catalog")
def cards_search_catalog(
    ctx: Context,
    q: Annotated[
        str | None,
        Field(
            description="Part of the card's name, English or French (^ anchors "
            "to the start, $ to the end)"
        ),
    ] = None,
    set_code: Annotated[
        str | None, Field(description="One set, by code (cards_list_sets)")
    ] = None,
    number: Annotated[
        str | None, Field(description="Part of the card number, e.g. 057")
    ] = None,
    rarity: Rarities = None,
    prints: Annotated[
        list[str] | None,
        Field(description="Cards printed in one of these prints (cards_list_filters)"),
    ] = None,
    supertype: Annotated[
        list[str] | None, Field(description="Pokémon, Trainer or Energy")
    ] = None,
    sort: Annotated[Sort, Field(description="Order of the results")] = "name_asc",
    name_lang: NameLang = "en",
    page: Page = 1,
    page_size: PageSize = PAGE_SIZE,
) -> s.CatalogResults:
    with tool_user(ctx, APP) as (db, user), _catalog_errors():
        catalog.check_variant_types(prints)
        found = catalog.browse(
            db,
            user,
            search_term=q,
            set_code=set_code,
            supertype=supertype,
            rarity=rarity,
            card_number=number,
            variant_type=prints,
            sort=sort,
            name_language=name_lang,
            page=page,
            page_size=page_size,
        )
        ids = [card.id for card in found.items]
        rows = _catalog_rows(db, ids)
        owned = collection.owned_by_print(db, user, ids)
        cards = [
            s.CatalogResult(
                **_brief_fields(rows[i]),
                owned=_in_order(owned[i]) if i in owned else None,
            )
            for i in ids
        ]
    return s.CatalogResults(
        total=found.total,
        page=page,
        next_page=_next_page(page, page_size, found.total),
        cards=cards,
    )


@mcp_tool("cards_get_card")
def cards_get_card(
    ctx: Context,
    card_id: Annotated[int, Field(description="The card's catalog id (id)")],
) -> s.CardDetail:
    with tool_user(ctx, APP) as (db, user), _catalog_errors():
        card = catalog.catalog_card(db, card_id)
        mine = collection.owned_card(db, user, card_id)
        owned = {v.variant_type: v.quantity for v in mine.variants} if mine else {}
        return s.CardDetail(
            **_brief_fields(card),
            owned=_in_order(owned) or None,
            quantity=mine.quantity if mine else None,
            series=card.series,
            release_date=card.release_date,
            set_card_count=card.card_count,
            in_decks=(_in_order(mine.allocated_variants) or None) if mine else None,
            available=mine.available if mine else None,
        )


@mcp_tool("cards_search_collection")
def cards_search_collection(
    ctx: Context,
    q: Annotated[
        str | None,
        Field(description="Part of the card's name, English or French"),
    ] = None,
    set_code: Annotated[str | None, Field(description="One set, by code")] = None,
    number: Annotated[str | None, Field(description="Part of the card number")] = None,
    rarity: Rarities = None,
    prints: Annotated[
        list[str] | None, Field(description="Cards owned in one of these prints")
    ] = None,
    supertype: Annotated[
        list[str] | None, Field(description="Pokémon, Trainer or Energy")
    ] = None,
    available: Annotated[
        Literal["available", "unavailable"] | None,
        Field(
            description="available: some copy outside decks; unavailable: every "
            "copy is in a deck"
        ),
    ] = None,
    sort: Annotated[Sort, Field(description="Order of the results")] = "name_asc",
    name_lang: NameLang = "en",
    page: Page = 1,
    page_size: PageSize = PAGE_SIZE,
) -> s.CollectionResults:
    with tool_user(ctx, APP) as (db, user), _catalog_errors():
        catalog.check_variant_types(prints)
        found = collection.search_cards(
            db,
            user,
            search_term=q,
            set_code=set_code,
            supertype=supertype,
            rarity=rarity,
            card_number=number,
            variant_type=prints,
            available=available,
            sort=sort,
            name_language=name_lang,
            page=page,
            page_size=page_size,
        )
        rows = _catalog_rows(db, (card.catalog_id for card in found.items))
        cards = [
            s.CollectionCard(
                **_brief_fields(rows[card.catalog_id]),
                owned=_in_order({v.variant_type: v.quantity for v in card.variants}),
                quantity=card.quantity,
                in_decks=_in_order(card.allocated_variants) or None,
                available=card.available,
            )
            for card in found.items
        ]
    return s.CollectionResults(
        total=found.total,
        page=page,
        next_page=_next_page(page, page_size, found.total),
        total_quantity=found.total_quantity,
        collection_total_quantity=found.collection_total_quantity,
        cards=cards,
    )


@mcp_tool("cards_list_sets")
def cards_list_sets(
    ctx: Context,
    series: Annotated[
        str | None,
        Field(
            description="Only one series, e.g. Scarlet & Violet (cards_list_filters)"
        ),
    ] = None,
    rarity: SetRarities = None,
    prints: Annotated[
        list[str] | None,
        Field(
            description="The prints to count, each on its own (default standard), "
            "e.g. standard and reverse"
        ),
    ] = None,
    every_print: Annotated[
        bool, Field(description="Count every print of every card on its own")
    ] = False,
    include_incoming: IncludeIncoming = True,
    exclude_deck_copies: ExcludeDecks = False,
) -> s.SetList:
    with tool_user(ctx, APP) as (db, user), _catalog_errors():
        sets = catalog.list_sets(
            db,
            user,
            rarity=rarity or list(SET_PAGE_RARITIES),
            # Always print by print: never a card owned in any print.
            variant_type=prints or (None if every_print else ["standard"]),
            reverse=every_print,
            include_incoming=include_incoming,
            exclude_deck_allocated=exclude_deck_copies,
        )
        # The route names a set in the account's language; the English
        # name is the one beside `set_name_fr`.
        english = dict(
            db.execute(
                select(m.CardCatalog.set_code, m.CardCatalog.set_name).distinct()
            ).all()
        )
    briefs = [
        s.SetBrief(
            set_code=row.set_code,
            set_name=english.get(row.set_code, row.set_name),
            set_name_fr=_french(
                row.set_name_fr, english.get(row.set_code, row.set_name)
            ),
            series=row.series,
            release_date=row.release_date,
            completion_owned=row.completion_owned,
            completion_total=row.completion_total,
            completion_percent=row.completion_percent,
        )
        for row in sets
        if (series is None or row.series == series)
        and row.series not in UNLISTED_SERIES
        and row.set_code not in UNLISTED_SETS
    ]
    return s.SetList(total=len(briefs), sets=briefs)


@mcp_tool("cards_set_missing")
def cards_set_missing(
    ctx: Context,
    set_codes: Annotated[
        list[str],
        Field(
            min_length=1,
            max_length=MAX_SETS,
            description="The sets, by code (cards_list_sets)",
        ),
    ],
    prints: Annotated[
        list[str] | None,
        Field(
            description="The prints to check, each on its own (default standard), "
            "e.g. standard and reverse"
        ),
    ] = None,
    rarity: SetRarities = None,
    include_incoming: IncludeIncoming = True,
    exclude_deck_copies: ExcludeDecks = False,
    page: Page = 1,
    page_size: PageSize = PAGE_SIZE,
) -> s.MissingCards:
    with tool_user(ctx, APP) as (db, user), _catalog_errors():
        lines = catalog.missing_cards(
            db,
            user,
            set_codes,
            prints=catalog.selected_prints(prints),
            rarity=rarity or list(SET_PAGE_RARITIES),
            exclude_deck_allocated=exclude_deck_copies,
            include_incoming=include_incoming,
        )
        # Paged after the query: a few sets' missing cards are a few hundred
        # rows, and the export's order stays the single source of truth.
        start = (page - 1) * page_size
        cards = [
            s.MissingCard(
                id=card.id,
                name=card.name,
                name_fr=_french(card.display_name, card.name),
                set_code=card.set_code,
                number=card.card_number,
                rarity=card.rarity,
                print=variant,
            )
            for card, variant in lines[start : start + page_size]
        ]
    return s.MissingCards(
        total=len(lines),
        page=page,
        next_page=_next_page(page, page_size, len(lines)),
        cards=cards,
    )


@mcp_tool("cards_collection_history")
def cards_collection_history(
    ctx: Context,
    q: Annotated[
        str | None, Field(description="Part of the card's name, English or French")
    ] = None,
    page: Page = 1,
    page_size: PageSize = PAGE_SIZE,
) -> s.HistoryResults:
    with tool_user(ctx, APP) as (db, user):
        found = collection.history(
            db, user, search_term=q, page=page, page_size=page_size
        )
        rows = _catalog_rows(db, (event.catalog_id for event in found.items))
        events = []
        for event in found.items:
            card = rows[event.catalog_id]
            events.append(
                s.HistoryEvent(
                    at=event.created_at,
                    card_id=card.id,
                    name=card.name,
                    name_fr=_french(card.display_name, card.name),
                    set_code=card.set_code,
                    number=card.card_number,
                    print=event.variant_type,
                    action=event.action,
                    source=event.source,
                    # None before an addition and after a removal: none owned.
                    old_quantity=event.old_quantity or 0,
                    new_quantity=event.new_quantity or 0,
                )
            )
    return s.HistoryResults(
        total=found.total,
        page=page,
        next_page=_next_page(page, page_size, found.total),
        events=events,
    )


@mcp_tool("cards_list_filters")
def cards_list_filters(
    ctx: Context,
    kind: Annotated[
        Literal["series", "rarities", "prints", "supertypes"] | None,
        Field(description="Only this list (default all four)"),
    ] = None,
) -> s.FilterValues:
    lists = {
        "series": catalog.series,
        "rarities": catalog.rarities,
        "prints": lambda db: ["standard", *catalog.variant_types(db)],
        "supertypes": catalog.supertypes,
    }
    with tool_user(ctx, APP) as (db, _):
        return s.FilterValues(
            **{
                name: read(db)
                for name, read in lists.items()
                if kind is None or name == kind
            }
        )
