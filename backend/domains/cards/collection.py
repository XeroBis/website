"""The read side of a user's card collection: owned cards with their prints,
deck allocations and availability, search, filter options and the ownership
history (see features.md "Cards").

Every function takes `(db, user, …)` and returns the API schemas, so the REST
routes and any other caller (the MCP tools) answer the same thing. Nothing
here depends on FastAPI.
"""

from collections.abc import Sequence
from typing import Literal

from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session, contains_eager, selectinload

from core.models import User
from domains.cards import deck_rules, display, search
from domains.cards import models as m
from domains.cards import schemas as s
from domains.cards.variant_order import variant_sort_key

type Availability = Literal["available", "unavailable"]


def with_details(query: Select) -> Select:
    """Load what CardOut needs in batched queries."""
    return query.options(
        selectinload(m.Card.catalog_card).selectinload(m.CardCatalog.variants),
        selectinload(m.Card.variant_quantities),
    )


def cards_out(
    db: Session, cards: Sequence[m.Card], language: str | None
) -> list[s.CardOut]:
    """CardOut for each card, with allocations and decks for all of them in
    two grouped queries. `cards` need their details loaded (with_details)."""
    ids = [card.id for card in cards]
    allocated: dict[int, dict[str, int]] = {}
    for (card_id, variant), copies in deck_rules.allocated_by_print(db, ids).items():
        allocated.setdefault(card_id, {})[variant] = copies
    decks: dict[int, list[s.DeckUsage]] = {}
    if ids:
        rows = db.execute(
            select(
                m.DeckCard.card_id,
                m.Deck.id,
                m.Deck.name,
                func.sum(m.DeckCard.quantity_in_deck),
            )
            .join(m.Deck, m.Deck.id == m.DeckCard.deck_id)
            .where(m.DeckCard.card_id.in_(ids))
            .group_by(m.DeckCard.card_id, m.Deck.id)
            .order_by(m.Deck.name)
        )
        for card_id, deck_id, deck_name, copies in rows:
            decks.setdefault(card_id, []).append(
                s.DeckUsage(
                    deck_id=deck_id, deck_name=deck_name, quantity_in_deck=copies
                )
            )

    result = []
    for card in cards:
        catalog = card.catalog_card
        scans = {v.variant_type: v for v in catalog.variants}
        quantity = sum(vq.quantity for vq in card.variant_quantities)
        by_print = allocated.get(card.id, {})
        result.append(
            s.CardOut(
                id=card.id,
                catalog_id=card.catalog_id,
                variants=[
                    s.OwnedVariantOut(
                        variant_type=vq.variant_type,
                        quantity=vq.quantity,
                        image_path_fr=getattr(
                            scans.get(vq.variant_type), "image_path_fr", None
                        ),
                        image_path_us=getattr(
                            scans.get(vq.variant_type), "image_path_us", None
                        ),
                    )
                    for vq in card.variant_quantities
                ],
                quantity=quantity,
                created_at=card.created_at,
                name=display.card_name(catalog, language),
                set_name=display.set_name(
                    catalog.set_name, catalog.set_name_fr, language
                ),
                set_code=catalog.set_code,
                card_number=catalog.card_number,
                image_path=display.image_path(catalog, language),
                supertype=catalog.supertype,
                rarity=catalog.rarity,
                series=catalog.series,
                card_count=catalog.card_count,
                release_date=catalog.release_date,
                allocated=sum(by_print.values()),
                allocated_variants=by_print,
                available=quantity - sum(by_print.values()),
                decks=decks.get(card.id, []),
            )
        )
    return result


def owned_by_print(
    db: Session, user: User, catalog_ids: Sequence[int]
) -> dict[int, dict[str, int]]:
    """Copies the user owns of each of these catalog cards, per print (cards
    not owned are left out)."""
    if not catalog_ids:
        return {}
    vq = m.CardVariantQuantity
    rows = db.execute(
        select(m.Card.catalog_id, vq.variant_type, vq.quantity)
        .join(vq, vq.card_id == m.Card.id)
        .where(m.Card.user_id == user.id, m.Card.catalog_id.in_(catalog_ids))
    )
    owned: dict[int, dict[str, int]] = {}
    for catalog_id, variant, quantity in rows:
        owned.setdefault(catalog_id, {})[variant] = quantity
    return owned


def owned_card(db: Session, user: User, catalog_id: int) -> s.CardOut | None:
    """The user's copies of one catalog card, or None when not owned."""
    card = db.scalar(
        with_details(select(m.Card)).where(
            m.Card.user_id == user.id, m.Card.catalog_id == catalog_id
        )
    )
    return cards_out(db, [card], user.language)[0] if card else None


def filter_options(db: Session, user: User) -> s.CollectionFilterOptions:
    """Sets, rarities and non-standard prints the user owns."""
    owned_catalog = select().select_from(m.Card).join(m.Card.catalog_card)
    owned_catalog = owned_catalog.where(m.Card.user_id == user.id)
    sets = db.execute(
        owned_catalog.add_columns(
            m.CardCatalog.set_code,
            m.CardCatalog.set_name,
            func.max(m.CardCatalog.set_name_fr).label("set_name_fr"),
        ).group_by(m.CardCatalog.set_code, m.CardCatalog.set_name)
    ).all()
    rarity = m.CardCatalog.rarity
    rarities = db.scalars(
        owned_catalog.add_columns(rarity)
        .where(rarity.isnot(None))
        .distinct()
        .order_by(rarity)
    ).all()
    variant = m.CardVariantQuantity.variant_type
    prints = db.scalars(
        select(variant)
        .distinct()
        .join(m.Card, m.Card.id == m.CardVariantQuantity.card_id)
        .where(m.Card.user_id == user.id, variant != "standard")
    ).all()
    set_options = [
        s.SetOption(
            set_code=row.set_code,
            set_name=display.set_name(row.set_name, row.set_name_fr, user.language),
        )
        for row in sets
    ]
    return s.CollectionFilterOptions(
        sets=sorted(set_options, key=lambda o: (o.set_name.lower(), o.set_code)),
        rarities=rarities,
        owned_variant_types=sorted(prints, key=variant_sort_key),
    )


def search_cards(
    db: Session,
    user: User,
    *,
    search_term: str | None = None,
    set_code: str | None = None,
    set_name: str | None = None,
    supertype: Sequence[str] | None = None,
    rarity: Sequence[str] | None = None,
    card_number: str | None = None,
    variant_type: Sequence[str] | None = None,
    available: Availability | None = None,
    sort: str = "name_asc",
    name_language: str | None = None,
    page: int = 1,
    page_size: int = 50,
) -> s.CardPage:
    """The Collection page: the catalog browse's filters and sorts over the
    user's cards, plus availability (some copy outside decks, or none) and
    owned prints (`variant_type`). Name sorts follow `name_language`
    (default the account's language)."""
    vq = m.CardVariantQuantity
    owned_copies = (
        select(vq.card_id, func.sum(vq.quantity).label("quantity"))
        .join(m.Card, m.Card.id == vq.card_id)
        .where(m.Card.user_id == user.id)
        .group_by(vq.card_id)
        .subquery()
    )
    in_decks = (
        select(
            m.DeckCard.card_id,
            func.sum(m.DeckCard.quantity_in_deck).label("allocated"),
        )
        .join(m.Card, m.Card.id == m.DeckCard.card_id)
        .where(m.Card.user_id == user.id)
        .group_by(m.DeckCard.card_id)
        .subquery()
    )
    conditions = [
        m.Card.user_id == user.id,
        *search.card_filters(
            search_term, set_code, set_name, supertype, rarity, card_number
        ),
    ]
    if variant_type:
        conditions.append(
            m.Card.variant_quantities.any(vq.variant_type.in_(variant_type))
        )
    if available:
        spare = owned_copies.c.quantity - func.coalesce(in_decks.c.allocated, 0)
        conditions.append(spare > 0 if available == "available" else spare <= 0)

    def filtered(*columns):
        # owned_copies and in_decks have one row per card, so the joins add
        # no duplicates for the window sums to count twice.
        return (
            select(*columns)
            .select_from(m.Card)
            .join(m.Card.catalog_card)
            .join(owned_copies, owned_copies.c.card_id == m.Card.id)
            .outerjoin(in_decks, in_decks.c.card_id == m.Card.id)
            .where(*conditions)
        )

    rows = db.execute(
        filtered(
            m.Card,
            func.count().over().label("total"),
            func.sum(owned_copies.c.quantity).over().label("total_quantity"),
        )
        .options(
            contains_eager(m.Card.catalog_card).selectinload(m.CardCatalog.variants),
            selectinload(m.Card.variant_quantities),
        )
        .order_by(
            *search.order_by(sort, search.name_column(name_language or user.language))
        )
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    if rows:
        total, total_quantity = rows[0].total, rows[0].total_quantity
    else:
        total, total_quantity = db.execute(
            filtered(func.count(), func.coalesce(func.sum(owned_copies.c.quantity), 0))
        ).one()
    collection_total = db.scalar(
        select(func.coalesce(func.sum(vq.quantity), 0))
        .join(m.Card, m.Card.id == vq.card_id)
        .where(m.Card.user_id == user.id)
    )
    return s.CardPage(
        total=total,
        page=page,
        page_size=page_size,
        total_quantity=total_quantity,
        collection_total_quantity=collection_total,
        items=cards_out(db, [row[0] for row in rows], user.language),
    )


def history(
    db: Session,
    user: User,
    *,
    search_term: str | None = None,
    page: int = 1,
    page_size: int = 50,
) -> s.CollectionHistoryPage:
    """Every ownership change, newest first; `search_term` matches the card
    name like the catalog search."""
    entries = m.CollectionHistory
    conditions = [entries.user_id == user.id]
    if search_term:
        conditions.append(search.name_filter(search_term))
    query = (
        select(entries, m.CardCatalog)
        .join(m.CardCatalog, m.CardCatalog.id == entries.catalog_id)
        .where(*conditions)
    )
    rows = db.execute(
        query.add_columns(func.count().over().label("total"))
        .order_by(entries.created_at.desc(), entries.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    if rows:
        total = rows[0].total
    else:
        total = db.scalar(
            select(func.count())
            .select_from(entries)
            .join(m.CardCatalog, m.CardCatalog.id == entries.catalog_id)
            .where(*conditions)
        )
    language = user.language
    return s.CollectionHistoryPage(
        total=total,
        page=page,
        page_size=page_size,
        items=[
            s.CollectionHistoryOut(
                id=entry.id,
                catalog_id=entry.catalog_id,
                variant_type=entry.variant_type,
                action=entry.action,
                source=entry.source,
                old_quantity=entry.old_quantity,
                new_quantity=entry.new_quantity,
                created_at=entry.created_at,
                name=display.card_name(card, language),
                set_name=display.set_name(card.set_name, card.set_name_fr, language),
                image_path=display.image_path(card, language),
            )
            for entry, card, _ in rows
        ],
    )
