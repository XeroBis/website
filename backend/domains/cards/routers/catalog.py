"""The shared catalog: browse/search, sets with the user's completion, missing
numbers, filter options, one card's details and where it's used. Any cards
user reads; only admins correct a name. The reads live in
`domains/cards/catalog.py`; these routes parse, call and map its errors."""

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import and_, exists, func, select
from sqlalchemy.orm import Session

from core.database import get_db
from core.deps import require_admin
from core.models import User
from domains.cards import catalog, decklists, display, search
from domains.cards import models as m
from domains.cards import schemas as s
from domains.cards.access import cards_user, not_found
from domains.cards.variant_order import variant_sort_key

router = APIRouter(prefix="/catalog", tags=["cards"])


@contextmanager
def _http_errors() -> Iterator[None]:
    """The catalog's domain errors as the API's 404 and 422."""
    try:
        yield
    except catalog.NotFoundError as err:
        raise not_found(str(err)) from err
    except catalog.InvalidError as err:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(err)) from err


# ── browse ───────────────────────────────────────────────────────────────────


@router.get("", response_model=s.CatalogPage)
def browse_catalog(
    search_term: str | None = Query(None, alias="search"),
    set_code: str | None = None,
    set_name: str | None = Query(None, description="Partial set name"),
    supertype: list[str] | None = Query(None),
    rarity: list[str] | None = Query(None, description="Raw rarity values"),
    card_number: str | None = Query(None, description="Partial card number"),
    variant_type: list[str] | None = Query(
        None, description="Cards printed in one of these variants"
    ),
    sort: str = Query("name_asc", description=", ".join(search.SORT_OPTIONS)),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    user: User = Depends(cards_user),
    db: Session = Depends(get_db),
):
    return catalog.browse(
        db,
        user,
        search_term=search_term,
        set_code=set_code,
        set_name=set_name,
        supertype=supertype,
        rarity=rarity,
        card_number=card_number,
        variant_type=variant_type,
        sort=sort,
        page=page,
        page_size=page_size,
    )


# ── sets ─────────────────────────────────────────────────────────────────────


@router.get("/sets", response_model=list[s.SetOut])
def list_sets(
    rarity: list[str] | None = Query(None, description="Raw rarity values"),
    variant_type: list[str] | None = Query(
        None, description="Count each of these prints independently"
    ),
    reverse: bool = Query(False, description="Count every print of every card"),
    include_incoming: bool = Query(
        False, description="Copies on incoming purchase lists count as owned"
    ),
    exclude_deck_allocated: bool = Query(
        False, description="Copies in normal decks don't count as owned"
    ),
    user: User = Depends(cards_user),
    db: Session = Depends(get_db),
):
    """Every set with the user's completion: see `catalog.list_sets`."""
    with _http_errors():
        return catalog.list_sets(
            db,
            user,
            rarity=rarity,
            variant_type=variant_type,
            reverse=reverse,
            include_incoming=include_incoming,
            exclude_deck_allocated=exclude_deck_allocated,
        )


@router.get("/sets/{set_code}/cards", response_model=list[s.CatalogCardOut])
def list_set_cards(
    set_code: str, user: User = Depends(cards_user), db: Session = Depends(get_db)
):
    """Every card of a set, by number (numeric first, then the others)."""
    with _http_errors():
        return catalog.set_cards(db, user, set_code)


# ── missing cards as text ────────────────────────────────────────────────────


MISSING_BLOCK_SIZE = 150


def _print_label(variant_type: str) -> str:
    return variant_type.replace("_", " ").title()


@router.get("/sets/missing/summary", response_model=list[s.SetMissingOut])
def sets_missing_summary(
    rarity: list[str] | None = Query(None, description="Raw rarity values"),
    variant_type: list[str] | None = Query(None, description="Exact prints"),
    set_code: list[str] | None = Query(None, description="Only these sets"),
    exclude_deck_allocated: bool = Query(
        False, description="Copies in normal decks don't count as owned"
    ),
    include_incoming: bool = Query(
        True, description="Copies on incoming purchase lists count as owned"
    ),
    user: User = Depends(cards_user),
    db: Session = Depends(get_db),
):
    """Per set with something missing, the cards the export would list and
    the selected cards, one per (card, print)."""
    with _http_errors():
        return catalog.missing_summary(
            db,
            user,
            rarity=rarity,
            variant_type=variant_type,
            set_code=set_code,
            exclude_deck_allocated=exclude_deck_allocated,
            include_incoming=include_incoming,
        )


@router.post("/sets/missing/text", response_class=Response)
def export_sets_missing_text(
    body: s.SetCodes,
    rarity: list[str] | None = Query(None, description="Raw rarity values"),
    variant_type: list[str] | None = Query(None, description="Exact prints"),
    format: decklists.Format = "cardmarket",
    language: Literal["en", "fr"] = "en",
    exclude_deck_allocated: bool = Query(
        False, description="Copies in normal decks don't count as owned"
    ),
    include_incoming: bool = Query(
        True, description="Copies on incoming purchase lists count as owned"
    ),
    user: User = Depends(cards_user),
    db: Session = Depends(get_db),
):
    """The cards of these sets the user owns no copy of (shopping list), in
    lists of up to 150 headed `<Prints> i/n` (see `MISSING_BLOCK_SIZE`), as a
    TCGplayer/PTCGL, Cardmarket or Cardnexus list: names in `language`
    (moves and sets English; Cardnexus always English). The standard print
    has the first list to itself, every reverse print (plain or ball) shares
    the next one, and any other print has its own. Cardnexus refuses any line
    that isn't a card, so its lists are neither headed nor cut: one block
    per list."""
    with _http_errors():
        prints = catalog.selected_prints(variant_type)
        missing = catalog.missing_cards(
            db,
            user,
            body.set_codes,
            prints=prints,
            rarity=rarity,
            exclude_deck_allocated=exclude_deck_allocated,
            include_incoming=include_incoming,
        )
    # Standard never shares a list with a reverse, and all the reverses go
    # together, so each list is imported with a single print setting.
    lists: dict[str, list[tuple[m.CardCatalog, str]]] = {}
    for card, variant in missing:
        key = "reverse" if variant.startswith("reverse") else variant
        lists.setdefault(key, []).append((card, variant))
    blocks = []
    for key in sorted(lists, key=variant_sort_key):
        lines = lists[key]
        label = " + ".join(
            _print_label(v) for v in prints if any(line[1] == v for line in lines)
        )
        if format == "cardnexus":
            entries = [decklists.entry(card, 1, language, v) for card, v in lines]
            blocks.append(decklists.render(entries, format))
            continue
        chunks = [
            lines[i : i + MISSING_BLOCK_SIZE]
            for i in range(0, len(lines), MISSING_BLOCK_SIZE)
        ]
        for i, chunk in enumerate(chunks, 1):
            entries = [decklists.entry(card, 1, language, v) for card, v in chunk]
            blocks.append(
                f"{label} {i}/{len(chunks)}\n" + decklists.render(entries, format)
            )
    return Response("\n\n".join(blocks), media_type="text/plain")


# ── missing numbers ──────────────────────────────────────────────────────────


def _intervals(states: dict[int, str]) -> list[dict[str, int]]:
    """Inclusive ranges over consecutive numbers: they start and end on a
    missing number ("anchor"), can cross other rarities ("bridge"), and are
    cut by an owned number ("stop") or a gap in the numbering."""
    result: list[dict[str, int]] = []

    def flush(run: list[tuple[int, str]]) -> None:
        start = last_anchor = None
        for number, state in run:
            if state == "stop":
                if start is not None:
                    result.append({"start_number": start, "end_number": last_anchor})
                start = last_anchor = None
            elif state == "anchor":
                start = number if start is None else start
                last_anchor = number
        if start is not None:
            result.append({"start_number": start, "end_number": last_anchor})

    run: list[tuple[int, str]] = []
    previous = None
    for number, state in sorted(states.items()):
        if previous is not None and number != previous + 1:
            flush(run)
            run = []
        run.append((number, state))
        previous = number
    flush(run)
    return result


@router.get("/missing-intervals", response_model=list[s.MissingSetIntervals])
def list_missing_intervals(
    rarity: list[str] | None = Query(None, description="Raw rarity values"),
    variant_type: str | None = Query(None, description="One exact print"),
    reverse: bool = Query(False, description="Same as variant_type=reverse"),
    include_incoming: bool = Query(
        True, description="Copies on incoming purchase lists count as owned"
    ),
    user: User = Depends(cards_user),
    db: Session = Depends(get_db),
):
    """The user's missing numeric card numbers per set, as ranges. Only sets
    with at least one missing selected card. A number shared by several
    selected cards stays missing until all of them are owned (or incoming,
    with `include_incoming`)."""
    requested = variant_type or ("reverse" if reverse else None)
    if requested is not None:
        with _http_errors():
            catalog.check_variant_types([requested])
    number = search.numeric_card_number()
    query = (
        select(
            m.CardCatalog.id,
            m.CardCatalog.set_code,
            m.CardCatalog.set_name,
            m.CardCatalog.set_name_fr,
            m.CardCatalog.series,
            number.label("number"),
            m.CardCatalog.rarity,
            m.Card.id.label("owned_card_id"),
        )
        .outerjoin(m.Card, catalog.owned_by(user.id))
        .where(number.isnot(None))
    )
    if requested:
        query = (
            query.add_columns(m.CardVariantQuantity.quantity.label("variant_quantity"))
            .outerjoin(
                m.CardVariantQuantity,
                and_(
                    m.CardVariantQuantity.card_id == m.Card.id,
                    m.CardVariantQuantity.variant_type == requested,
                ),
            )
            .where(
                exists().where(
                    m.CardCatalogVariant.card_catalog_id == m.CardCatalog.id,
                    m.CardCatalogVariant.variant_type == requested,
                )
            )
        )

    if include_incoming:
        incoming = catalog.incoming_copies(user.id, requested)
        query = query.add_columns(incoming.c.copies.label("incoming")).outerjoin(
            incoming, incoming.c.catalog_id == m.CardCatalog.id
        )

    grouped: dict[tuple[str, str, str | None], dict[int, str]] = {}
    for row in db.execute(query):
        owned = row.owned_card_id is not None
        if requested:
            owned = owned and (row.variant_quantity or 0) > 0
        if include_incoming:
            owned = owned or (row.incoming or 0) > 0
        selected = not rarity or row.rarity in rarity
        name = display.set_name(row.set_name, row.set_name_fr, user.language)
        states = grouped.setdefault((row.set_code, name, row.series), {})
        previous = states.get(row.number)
        if selected and not owned:
            states[row.number] = "anchor"
        elif selected and previous != "anchor":
            states[row.number] = "stop"
        elif previous is None:
            states[row.number] = "bridge"

    def numbers(states: dict[int, str], state: str) -> list[int]:
        return sorted(n for n, st in states.items() if st == state)

    result = [
        s.MissingSetIntervals(
            set_code=code,
            set_name=name,
            series=series,
            symbol_path=display.set_asset_paths(series, code)["symbol_path"],
            missing_count=len(numbers(states, "anchor")),
            intervals=_intervals(states),
            missing_numbers=numbers(states, "anchor"),
            owned_numbers=numbers(states, "stop"),
            excluded_numbers=numbers(states, "bridge"),
        )
        for (code, name, series), states in grouped.items()
        if "anchor" in states.values()
    ]
    return sorted(result, key=lambda r: (r.set_name.lower(), r.set_code))


# ── filter options ───────────────────────────────────────────────────────────


@router.get("/supertypes", response_model=list[str])
def list_supertypes(_: User = Depends(cards_user), db: Session = Depends(get_db)):
    return catalog.supertypes(db)


@router.get("/rarities", response_model=list[str])
def list_rarities(_: User = Depends(cards_user), db: Session = Depends(get_db)):
    return catalog.rarities(db)


@router.get("/variant-types", response_model=list[str])
def list_variant_types(_: User = Depends(cards_user), db: Session = Depends(get_db)):
    """Non-standard prints present anywhere in the catalog, in display order."""
    return catalog.variant_types(db)


# ── one card ─────────────────────────────────────────────────────────────────


def _catalog_card_or_404(db: Session, catalog_id: int) -> m.CardCatalog:
    with _http_errors():
        return catalog.catalog_card(db, catalog_id)


@router.get("/{catalog_id}", response_model=s.CatalogCardOut)
def get_catalog_card(
    catalog_id: int, user: User = Depends(cards_user), db: Session = Depends(get_db)
):
    with _http_errors():
        return catalog.get_card(db, user, catalog_id)


@router.patch("/{catalog_id}", response_model=s.CatalogCardOut)
def update_catalog_card_name(
    catalog_id: int,
    body: s.CatalogNameUpdate,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Correct the English name (a parsing mistake). The French name comes
    from the French source page; fix it there."""
    card = _catalog_card_or_404(db, catalog_id)
    name = body.name.strip()
    if not name:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Name is empty")
    card.name = name
    db.commit()
    return catalog.catalog_out(card, user.language)


@router.get("/{catalog_id}/variants", response_model=list[s.CatalogVariantOut])
def get_catalog_card_variants(
    catalog_id: int, _: User = Depends(cards_user), db: Session = Depends(get_db)
):
    return _catalog_card_or_404(db, catalog_id).variants


@router.get("/{catalog_id}/deck-usage", response_model=s.CatalogDeckUsage)
def get_catalog_card_deck_usage(
    catalog_id: int, user: User = Depends(cards_user), db: Session = Depends(get_db)
):
    """The user's normal decks holding owned copies of this card and their
    phantom decks wanting it, each with its copies per print."""
    _catalog_card_or_404(db, catalog_id)
    usage = select(
        m.Deck.id,
        m.Deck.name,
        m.DeckCard.variant_type,
        func.sum(m.DeckCard.quantity_in_deck),
    ).join(m.Deck.deck_cards)
    allocated = db.execute(
        usage.join(m.Card, m.Card.id == m.DeckCard.card_id)
        .where(m.Card.catalog_id == catalog_id, m.Card.user_id == user.id)
        .group_by(m.Deck.id, m.DeckCard.variant_type)
    ).all()
    phantom = db.execute(
        usage.where(
            m.DeckCard.catalog_id == catalog_id,
            m.Deck.deck_type == "phantom",
            m.Deck.user_id == user.id,
        ).group_by(m.Deck.id, m.DeckCard.variant_type)
    ).all()

    def out(rows) -> list[s.CatalogDeckUsageEntry]:
        decks: dict[int, s.CatalogDeckUsageEntry] = {}
        for deck_id, deck_name, variant, copies in rows:
            deck = decks.setdefault(
                deck_id,
                s.CatalogDeckUsageEntry(
                    deck_id=deck_id, deck_name=deck_name, quantity_in_deck=0
                ),
            )
            deck.quantity_in_deck += copies
            deck.variants.append(
                s.DeckPrintUsage(variant_type=variant, quantity_in_deck=copies)
            )
        for deck in decks.values():
            deck.variants.sort(key=lambda v: variant_sort_key(v.variant_type))
        return sorted(decks.values(), key=lambda deck: deck.deck_name)

    return s.CatalogDeckUsage(
        allocated_decks=out(allocated), phantom_decks=out(phantom)
    )
