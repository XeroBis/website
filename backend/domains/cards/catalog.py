"""The read side of the shared card catalog for one user: browse and search,
one card, filter values, sets with the user's completion and the cards they
miss (see features.md "Cards", data-model.md "Rules").

Every function takes `(db, user, …)` and returns the API schemas (or catalog
rows), so the REST routes and any other caller (the MCP tools) answer the same
thing. Nothing here depends on FastAPI: an unknown card or set raises
`NotFoundError` (the router: 404), a bad filter `InvalidError` (422).
"""

from collections.abc import Sequence

from sqlalchemy import Subquery, and_, case, desc, func, or_, select, true
from sqlalchemy.orm import Session, selectinload

from core.models import User
from domains.cards import display, search
from domains.cards import models as m
from domains.cards import schemas as s
from domains.cards.variant_order import ALL_VARIANT_TYPES, variant_sort_key


class NotFoundError(LookupError):
    """No such card or set in the catalog; the message names it ("Card")."""


class InvalidError(ValueError):
    """A filter value the catalog doesn't know."""


# ── shared pieces ────────────────────────────────────────────────────────────


def catalog_out(card: m.CardCatalog, language: str | None) -> s.CatalogCardOut:
    """A catalog card with its display fields in the viewer's language."""
    out = s.CatalogCardOut.model_validate(card)
    out.name = display.card_name(card, language)
    out.set_name = display.set_name(card.set_name, card.set_name_fr, language)
    out.image_path = display.image_path(card, language)
    return out


def check_variant_types(variant_types: Sequence[str] | None) -> None:
    if variant_types and any(v not in ALL_VARIANT_TYPES for v in variant_types):
        raise InvalidError("Unknown variant type")


def owned_by(user_id: int):
    """ON clause joining a catalog card to the user's collection row."""
    return and_(m.Card.catalog_id == m.CardCatalog.id, m.Card.user_id == user_id)


def incoming_copies(user_id: int, variant_type: str | None = None) -> Subquery:
    """Subquery `(catalog_id, copies)`: the user's copies on purchase lists
    not received, over every print or only `variant_type`."""
    row = m.PurchaseListCard
    query = (
        select(row.catalog_id, func.sum(row.quantity).label("copies"))
        .join(m.PurchaseList, m.PurchaseList.id == row.purchase_list_id)
        .where(m.PurchaseList.user_id == user_id, m.PurchaseList.received_at.is_(None))
    )
    if variant_type is not None:
        query = query.where(row.variant_type == variant_type)
    return query.group_by(row.catalog_id).subquery()


def _deck_copies_per_print() -> Subquery:
    """Subquery `(card_id, variant_type, copies)`: copies in normal decks per
    owned card and print (phantom deck rows have no `card_id`)."""
    row = m.DeckCard
    return (
        select(
            row.card_id,
            row.variant_type,
            func.sum(row.quantity_in_deck).label("copies"),
        )
        .where(row.card_id.isnot(None))
        .group_by(row.card_id, row.variant_type)
        .subquery()
    )


def _incoming_per_print(user_id: int) -> Subquery:
    """Subquery `(catalog_id, variant_type, copies)`: the user's copies on
    lists not received, per print."""
    row = m.PurchaseListCard
    return (
        select(row.catalog_id, row.variant_type, func.sum(row.quantity).label("copies"))
        .join(m.PurchaseList, m.PurchaseList.id == row.purchase_list_id)
        .where(m.PurchaseList.user_id == user_id, m.PurchaseList.received_at.is_(None))
        .group_by(row.catalog_id, row.variant_type)
        .subquery()
    )


# ── browse ───────────────────────────────────────────────────────────────────


def browse(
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
    sort: str = "name_asc",
    name_language: str | None = None,
    page: int = 1,
    page_size: int = 50,
) -> s.CatalogPage:
    """One page of the catalog under the browse filters; `variant_type`:
    cards printed in one of these prints. Name sorts follow `name_language`
    (default the account's language)."""
    conditions = search.card_filters(
        search_term, set_code, set_name, supertype, rarity, card_number
    )
    if variant_type:
        conditions.append(
            m.CardCatalog.variants.any(
                m.CardCatalogVariant.variant_type.in_(variant_type)
            )
        )

    # COUNT(*) OVER () rides on the page query instead of a second count. It
    # only exists on returned rows, so a page past the end counts separately.
    rows = db.execute(
        select(m.CardCatalog, func.count().over().label("total"))
        .where(*conditions)
        .options(selectinload(m.CardCatalog.variants))
        .order_by(
            *search.order_by(sort, search.name_column(name_language or user.language))
        )
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    if rows:
        total = rows[0].total
    else:
        total = db.scalar(
            select(func.count()).select_from(m.CardCatalog).where(*conditions)
        )
    return s.CatalogPage(
        total=total,
        page=page,
        page_size=page_size,
        items=[catalog_out(row[0], user.language) for row in rows],
    )


# ── one card ─────────────────────────────────────────────────────────────────


def catalog_card(db: Session, catalog_id: int) -> m.CardCatalog:
    """A catalog card, else `NotFoundError`."""
    found = db.get(m.CardCatalog, catalog_id)
    if found is None:
        raise NotFoundError("Card")
    return found


def get_card(db: Session, user: User, catalog_id: int) -> s.CatalogCardOut:
    return catalog_out(catalog_card(db, catalog_id), user.language)


# ── filter values ────────────────────────────────────────────────────────────


def supertypes(db: Session) -> list[str]:
    column = m.CardCatalog.supertype
    return list(
        db.scalars(select(column).distinct().where(column.isnot(None)).order_by(column))
    )


def rarities(db: Session) -> list[str]:
    column = m.CardCatalog.rarity
    return list(
        db.scalars(select(column).distinct().where(column.isnot(None)).order_by(column))
    )


def series(db: Session) -> list[str]:
    """Every series of the catalog, by name."""
    column = m.CardCatalog.series
    return list(
        db.scalars(select(column).distinct().where(column.isnot(None)).order_by(column))
    )


def variant_types(db: Session) -> list[str]:
    """Non-standard prints present anywhere in the catalog, in display order."""
    column = m.CardCatalogVariant.variant_type
    types = db.scalars(select(column).distinct().where(column != "standard")).all()
    return sorted(types, key=variant_sort_key)


# ── sets ─────────────────────────────────────────────────────────────────────


def list_sets(
    db: Session,
    user: User,
    *,
    rarity: Sequence[str] | None = None,
    variant_type: Sequence[str] | None = None,
    reverse: bool = False,
    include_incoming: bool = False,
    exclude_deck_allocated: bool = False,
) -> list[s.SetOut]:
    """One row per set, newest first, World Championships sets last, with the
    user's completion of the selected cards (see data-model.md "Rules").
    `include_incoming`: a card (or print) on an incoming purchase list counts
    as owned. `exclude_deck_allocated`: copies (of a print) in normal decks
    don't count, so a print is owned only with copies left outside decks.

    - No `variant_type`/`reverse`: a card counts when owned in any print;
      without `rarity`, only normal numbering (number ≤ card_count) counts.
    - `variant_type`: each existing selected print counts on its own, owned
      when that exact print has a positive quantity; all numbering.
    - `reverse` without `variant_type`: the same over every print.
    """
    check_variant_types(variant_type)
    card = m.CardCatalog
    number = search.numeric_card_number()
    by_print = bool(variant_type) or reverse
    if by_print:
        included = card.rarity.in_(rarity) if rarity else true()
    elif rarity:
        included = card.rarity.in_(rarity)
    else:
        included = and_(number.isnot(None), number <= card.card_count)

    series = func.max(card.series)
    release_date = func.min(card.release_date)
    query = select(
        card.set_code,
        card.set_name,
        func.max(card.set_name_fr).label("set_name_fr"),
        series.label("series"),
        func.max(card.card_count).label("card_count"),
        release_date.label("release_date"),
    ).outerjoin(m.Card, owned_by(user.id))
    if by_print:
        query = query.outerjoin(
            m.CardCatalogVariant, m.CardCatalogVariant.card_catalog_id == card.id
        ).outerjoin(
            m.CardVariantQuantity,
            and_(
                m.CardVariantQuantity.card_id == m.Card.id,
                m.CardVariantQuantity.variant_type == m.CardCatalogVariant.variant_type,
            ),
        )
        if variant_type:
            included = and_(
                included, m.CardCatalogVariant.variant_type.in_(variant_type)
            )
        has = m.CardVariantQuantity.quantity > 0
        if exclude_deck_allocated:
            in_decks = _deck_copies_per_print()
            query = query.outerjoin(
                in_decks,
                and_(
                    in_decks.c.card_id == m.Card.id,
                    in_decks.c.variant_type == m.CardCatalogVariant.variant_type,
                ),
            )
            has = (
                m.CardVariantQuantity.quantity - func.coalesce(in_decks.c.copies, 0) > 0
            )
        if include_incoming:
            incoming = _incoming_per_print(user.id)
            query = query.outerjoin(
                incoming,
                and_(
                    incoming.c.catalog_id == card.id,
                    incoming.c.variant_type == m.CardCatalogVariant.variant_type,
                ),
            )
            has = or_(has, incoming.c.copies > 0)
        owned = and_(included, has)
        unit = m.CardCatalogVariant.id
    else:
        has = m.Card.variant_quantities.any(m.CardVariantQuantity.quantity > 0)
        if exclude_deck_allocated:
            vq = m.CardVariantQuantity
            in_decks = _deck_copies_per_print()
            has = (
                select(vq.card_id)
                .outerjoin(
                    in_decks,
                    and_(
                        in_decks.c.card_id == vq.card_id,
                        in_decks.c.variant_type == vq.variant_type,
                    ),
                )
                .where(
                    vq.card_id == m.Card.id,
                    vq.quantity - func.coalesce(in_decks.c.copies, 0) > 0,
                )
                .exists()
            )
        if include_incoming:
            incoming = incoming_copies(user.id)
            query = query.outerjoin(incoming, incoming.c.catalog_id == card.id)
            has = or_(has, incoming.c.copies > 0)
        owned = and_(included, has)
        unit = card.id
    query = query.add_columns(
        func.count(case((included, unit))).label("total"),
        func.count(case((owned, unit))).label("owned"),
    )
    rows = db.execute(
        query.group_by(card.set_code, card.set_name).order_by(
            case((series == "World Championships", 1), else_=0),
            desc(release_date).nulls_last(),
            card.set_name,
        )
    ).all()
    return [
        s.SetOut(
            set_code=row.set_code,
            set_name=display.set_name(row.set_name, row.set_name_fr, user.language),
            set_name_fr=row.set_name_fr,
            series=row.series,
            series_display_name=display.series_name(row.series, user.language),
            card_count=row.card_count,
            release_date=row.release_date,
            **display.set_asset_paths(row.series, row.set_code),
            completion_owned=row.owned,
            completion_total=row.total,
            completion_percent=(
                round(row.owned / row.total * 100) if row.total else None
            ),
        )
        for row in rows
    ]


def set_cards(db: Session, user: User, set_code: str) -> list[s.CatalogCardOut]:
    """Every card of a set, by number (numeric first, then the others)."""
    cards = db.scalars(
        select(m.CardCatalog)
        .where(m.CardCatalog.set_code == set_code)
        .options(selectinload(m.CardCatalog.variants))
        .order_by(search.numeric_card_number().nulls_last(), m.CardCatalog.card_number)
    ).all()
    if not cards:
        raise NotFoundError("Set")
    return [catalog_out(card, user.language) for card in cards]


# ── missing cards ────────────────────────────────────────────────────────────


def _missing_query(
    user_id: int,
    rarity: Sequence[str] | None,
    exclude_deck_allocated: bool,
    include_incoming: bool,
    variant_type: str,
    set_codes: Sequence[str] | None = None,
):
    """Cards printed in `variant_type` (of `set_codes`, else every set) the
    user owns 0 times in that exact print; `exclude_deck_allocated` doesn't
    count copies (of that print) in normal decks; `include_incoming` counts
    copies on incoming purchase lists as owned."""
    vq = m.CardVariantQuantity
    owned_copies = (
        select(vq.card_id, func.sum(vq.quantity).label("copies"))
        .where(vq.variant_type == variant_type)
        .group_by(vq.card_id)
        .subquery()
    )
    have = func.coalesce(owned_copies.c.copies, 0)
    query = (
        select(m.CardCatalog)
        .outerjoin(m.Card, owned_by(user_id))
        .outerjoin(owned_copies, owned_copies.c.card_id == m.Card.id)
        .where(
            m.CardCatalog.variants.any(
                m.CardCatalogVariant.variant_type == variant_type
            )
        )
    )
    if set_codes is not None:
        query = query.where(m.CardCatalog.set_code.in_(set_codes))
    if exclude_deck_allocated:
        in_decks = (
            select(
                m.DeckCard.card_id,
                func.sum(m.DeckCard.quantity_in_deck).label("copies"),
            )
            .where(
                m.DeckCard.card_id.isnot(None),
                m.DeckCard.variant_type == variant_type,
            )
            .group_by(m.DeckCard.card_id)
            .subquery()
        )
        query = query.outerjoin(in_decks, in_decks.c.card_id == m.Card.id)
        have = have - func.coalesce(in_decks.c.copies, 0)
    if include_incoming:
        incoming = incoming_copies(user_id, variant_type)
        query = query.outerjoin(incoming, incoming.c.catalog_id == m.CardCatalog.id)
        have = have + func.coalesce(incoming.c.copies, 0)
    query = query.where(have <= 0)
    if rarity:
        query = query.where(m.CardCatalog.rarity.in_(rarity))
    return query


def selected_prints(variant_type: Sequence[str] | None) -> list[str]:
    """The selected prints, deduplicated in display order (default standard)."""
    check_variant_types(variant_type)
    return sorted(set(variant_type or ["standard"]), key=variant_sort_key)


def missing_summary(
    db: Session,
    user: User,
    *,
    rarity: Sequence[str] | None = None,
    variant_type: Sequence[str] | None = None,
    set_code: Sequence[str] | None = None,
    exclude_deck_allocated: bool = False,
    include_incoming: bool = True,
) -> list[s.SetMissingOut]:
    """Per set with something missing, the missing cards and the selected
    cards, one per (card, print)."""
    totals: dict[str, int] = {}
    missing: dict[str, int] = {}
    for variant in selected_prints(variant_type):
        printed = (
            select(m.CardCatalog.set_code, func.count())
            .join(m.CardCatalogVariant)
            .where(m.CardCatalogVariant.variant_type == variant)
            .group_by(m.CardCatalog.set_code)
        )
        if rarity:
            printed = printed.where(m.CardCatalog.rarity.in_(rarity))
        if set_code:
            printed = printed.where(m.CardCatalog.set_code.in_(set_code))
        for code, count in db.execute(printed):
            totals[code] = totals.get(code, 0) + count
        cards = _missing_query(
            user.id, rarity, exclude_deck_allocated, include_incoming, variant, set_code
        ).subquery()
        for code, count in db.execute(
            select(cards.c.set_code, func.count()).group_by(cards.c.set_code)
        ):
            missing[code] = missing.get(code, 0) + count
    return [
        s.SetMissingOut(
            set_code=code,
            missing=count,
            total=totals[code],
            completion_percent=round((totals[code] - count) / totals[code] * 100),
        )
        for code, count in sorted(missing.items())
    ]


def _missing_line_order(line: tuple[m.CardCatalog, str], set_rank: dict[str, int]):
    """By set (`set_rank`), then number (numeric first), then print."""
    card, variant = line
    number = card.card_number
    numeric = int(number) if number.isdigit() else None
    return (
        set_rank[card.set_code],
        numeric is None,
        numeric or 0,
        number,
        variant_sort_key(variant),
    )


def missing_cards(
    db: Session,
    user: User,
    set_codes: Sequence[str],
    *,
    prints: Sequence[str],
    rarity: Sequence[str] | None = None,
    exclude_deck_allocated: bool = False,
    include_incoming: bool = True,
) -> list[tuple[m.CardCatalog, str]]:
    """The (card, print) pairs of these sets the user owns no copy of, among
    `prints` (from `selected_prints`): sets in the Sets page's order (newest
    first, World Championships last), then by number, then print. An unknown
    set code raises `NotFoundError` naming them."""
    card = m.CardCatalog
    known = db.scalars(
        select(card.set_code)
        .where(card.set_code.in_(set_codes))
        .group_by(card.set_code, card.set_name)
        .order_by(
            case((func.max(card.series) == "World Championships", 1), else_=0),
            desc(func.min(card.release_date)).nulls_last(),
            card.set_name,
        )
    ).all()
    unknown = sorted(set(set_codes) - set(known))
    if unknown:
        raise NotFoundError(f"Set {', '.join(unknown)}")
    set_rank = {code: i for i, code in enumerate(known)}
    lines = [
        (found, variant)
        for variant in prints
        for found in db.scalars(
            _missing_query(
                user.id,
                rarity,
                exclude_deck_allocated,
                include_incoming,
                variant,
                known,
            )
        )
    ]
    return sorted(lines, key=lambda line: _missing_line_order(line, set_rank))
