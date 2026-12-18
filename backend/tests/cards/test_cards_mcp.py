"""Cards' MCP tools, called over the real `/mcp` route with a `cards: read`
token: the same data as `/api/cards` (English names with the French ones
beside them, without null fields), only ever the caller's collection."""

import json

import jsonschema
import pytest
from sqlalchemy import delete

from core import database
from core.mcp_catalog import TOOLS
from core.models import UserApp
from domains.cards.mcp_tools import SET_PAGE_RARITIES
from tests.cards.conftest import URL, add_catalog_card, make_deck, own, put_in_deck
from tests.mcp_client import Mcp, has_null, new_token

CARDS_TOOLS = [t.name for t in TOOLS if t.app == "cards"]


@pytest.fixture
def alice_mcp(client):
    session = Mcp(new_token(client, "alice@example.com", {"cards": "read"}))
    yield session
    session.close()


@pytest.fixture
def cat() -> dict[str, int]:
    """A small catalog: three cards of SVI with French names (one a Special
    Illustration Rare), and two of PAL, one a Trainer."""
    return {
        "sprigatito": add_catalog_card(
            card_number="1",
            name="Sprigatito",
            display_name="Poussacha",
            set_name_fr="Écarlate et Violet",
            card_count=2,
            release_date="2023-03-31",
        ),
        "fuecoco": add_catalog_card(
            card_number="2",
            name="Fuecoco",
            display_name="Chochodile",
            set_name_fr="Écarlate et Violet",
            card_count=2,
            release_date="2023-03-31",
        ),
        "secret": add_catalog_card(
            card_number="3",
            name="Miraidon ex",
            rarity="Special Illustration Rare",
            variants=("standard",),
            set_name_fr="Écarlate et Violet",
            card_count=2,
            release_date="2023-03-31",
        ),
        "pikachu": add_catalog_card(
            set_code="PAL",
            set_name="Paldea Evolved",
            card_number="57",
            name="Pikachu",
            variants=("standard",),
            card_count=193,
            release_date="2023-06-09",
        ),
        "nest": add_catalog_card(
            set_code="PAL",
            set_name="Paldea Evolved",
            card_number="58",
            name="Nest Ball",
            supertype="Trainer",
            rarity="Uncommon",
            variants=("standard",),
            card_count=193,
            release_date="2023-06-09",
        ),
    }


def add(client, catalog_id: int, variant: str = "standard", quantity: int = 1):
    r = client.post(
        f"{URL}/collection",
        json={"catalog_id": catalog_id, "variant_type": variant, "quantity": quantity},
    )
    assert r.status_code == 201, r.text
    return r.json()


def test_cards_tools_are_listed_read_only(alice_mcp):
    tools = alice_mcp.rpc("tools/list")["result"]["tools"]
    assert [t["name"] for t in tools] == CARDS_TOOLS
    for tool in tools:
        assert tool["annotations"]["readOnlyHint"] is True
        assert tool["annotations"]["openWorldHint"] is False


def test_a_cards_write_token_is_refused(client):
    new_token(client, "alice@example.com", {"cards": "read"})
    r = client.post(
        "/api/auth/mcp/tokens", json={"label": "w", "scopes": {"cards": "write"}}
    )
    assert r.status_code == 422


def test_a_token_without_cards_sees_no_cards_tool(cards_client):
    c = cards_client("carol@example.com", apps=("cards", "media"))
    carol = Mcp(new_token(c, "carol@example.com", {"media": "read"}))
    try:
        assert not [n for n in carol.tool_names() if n.startswith("cards_")]
        error = carol.call("cards_list_filters")["error"]
        assert error["message"] == "Unknown tool: cards_list_filters"
    finally:
        carol.close()


def test_losing_the_cards_grant_hides_the_tools(client, alice_mcp):
    with database.SessionLocal() as session:
        session.execute(delete(UserApp).where(UserApp.app == "cards"))
        session.commit()
    assert alice_mcp.tool_names() == []
    error = alice_mcp.call("cards_list_filters")["error"]
    assert error["message"] == "Unknown tool: cards_list_filters"


def test_search_catalog_by_french_name_with_owned_prints(client, cat, alice_mcp):
    add(client, cat["sprigatito"], "reverse", 2)
    add(client, cat["sprigatito"])
    answer = alice_mcp.result("cards_search_catalog", q="pouss")
    assert answer == {
        "total": 1,
        "page": 1,
        "cards": [
            {
                "id": cat["sprigatito"],
                "name": "Sprigatito",
                "name_fr": "Poussacha",
                "set_code": "SVI",
                "set_name": "Scarlet & Violet",
                "set_name_fr": "Écarlate et Violet",
                "number": "1",
                "rarity": "Common",
                "supertype": "Pokémon",
                "prints": ["standard", "reverse"],
                "owned": {"standard": 1, "reverse": 2},
            }
        ],
    }


def test_search_catalog_pages_and_filters(client, cat, alice_mcp):
    first = alice_mcp.result(
        "cards_search_catalog", set_code="SVI", sort="card_number_asc", page_size=2
    )
    assert first["total"] == 3
    assert [c["number"] for c in first["cards"]] == ["1", "2"]
    assert first["next_page"] == 2
    last = alice_mcp.result(
        "cards_search_catalog",
        set_code="SVI",
        sort="card_number_asc",
        page_size=2,
        page=2,
    )
    assert [c["number"] for c in last["cards"]] == ["3"]
    assert "next_page" not in last
    trainers = alice_mcp.result("cards_search_catalog", supertype=["Trainer"])
    assert [c["name"] for c in trainers["cards"]] == ["Nest Ball"]
    # Same cards as the route.
    route = client.get(f"{URL}/catalog", params={"set_code": "SVI"}).json()
    assert route["total"] == first["total"]


def test_name_sorts_follow_name_lang(client, cat, alice_mcp):
    add(client, cat["sprigatito"])
    add(client, cat["fuecoco"])
    for tool in ("cards_search_catalog", "cards_search_collection"):
        english = alice_mcp.result(tool, set_code="SVI", rarity=["Common"])
        assert [c["name"] for c in english["cards"]] == ["Fuecoco", "Sprigatito"]
        french = alice_mcp.result(
            tool, set_code="SVI", name_lang="fr", rarity=["Common"]
        )
        assert [c["name_fr"] for c in french["cards"]] == ["Chochodile", "Poussacha"]
        backwards = alice_mcp.result(
            tool, set_code="SVI", sort="name_desc", name_lang="fr", rarity=["Common"]
        )
        assert [c["name_fr"] for c in backwards["cards"]] == [
            "Poussacha",
            "Chochodile",
        ]


def test_an_unknown_print_is_a_tool_error(cat, alice_mcp):
    answer = alice_mcp.call("cards_search_catalog", prints=["golden"])["result"]
    assert answer["isError"] is True
    assert "Unknown variant type" in answer["content"][0]["text"]


def test_get_card_with_decks_and_availability(client, cat, alice_mcp):
    card = add(client, cat["fuecoco"], quantity=3)
    put_in_deck(make_deck(client.user_id), card["id"], 2)
    answer = alice_mcp.result("cards_get_card", card_id=cat["fuecoco"])
    assert answer["owned"] == {"standard": 3}
    assert answer["quantity"] == 3
    assert answer["in_decks"] == {"standard": 2}
    assert answer["available"] == 1
    assert answer["series"] == "Scarlet & Violet"
    assert answer["release_date"] == "2023-03-31"
    assert answer["set_card_count"] == 2


def test_get_card_not_owned_and_unknown(cat, alice_mcp):
    answer = alice_mcp.result("cards_get_card", card_id=cat["pikachu"])
    assert "owned" not in answer and "available" not in answer
    assert "quantity" not in answer
    assert "name_fr" not in answer  # same as the English name
    error = alice_mcp.call("cards_get_card", card_id=999_999)["result"]
    assert error["isError"] is True
    assert error["content"][0]["text"].endswith(": No such card in the catalog")


def test_search_collection_matches_the_route(client, cat, alice_mcp):
    add(client, cat["sprigatito"], quantity=2)
    card = add(client, cat["pikachu"])
    put_in_deck(make_deck(client.user_id), card["id"], 1)
    answer = alice_mcp.result("cards_search_collection", sort="name_asc")
    route = client.get(f"{URL}/collection/search").json()
    assert answer["total"] == route["total"] == 2
    assert answer["total_quantity"] == route["total_quantity"] == 3
    assert answer["collection_total_quantity"] == 3
    assert [c["name"] for c in answer["cards"]] == ["Pikachu", "Sprigatito"]
    pikachu = answer["cards"][0]
    assert pikachu["in_decks"] == {"standard": 1} and pikachu["available"] == 0
    spare = alice_mcp.result("cards_search_collection", available="available")
    assert [c["name"] for c in spare["cards"]] == ["Sprigatito"]


def test_list_sets_matches_the_route(client, cat, alice_mcp):
    add(client, cat["sprigatito"])
    answer = alice_mcp.result("cards_list_sets")
    route = client.get(
        f"{URL}/catalog/sets",
        params={"rarity": list(SET_PAGE_RARITIES), "include_incoming": True},
    ).json()
    assert [s["set_code"] for s in answer["sets"]] == [s["set_code"] for s in route]
    svi = next(s for s in answer["sets"] if s["set_code"] == "SVI")
    # Up to Double Rare, as the Sets page: the Special Illustration Rare isn't.
    assert (
        svi["completion_owned"],
        svi["completion_total"],
        svi["completion_percent"],
    ) == (1, 2, 50)
    assert svi["set_name_fr"] == "Écarlate et Violet" and "card_count" not in svi
    by_print = alice_mcp.result("cards_list_sets", prints=["reverse"])
    svi = next(s for s in by_print["sets"] if s["set_code"] == "SVI")
    assert (svi["completion_owned"], svi["completion_total"]) == (0, 2)
    only = alice_mcp.result("cards_list_sets", series="Nope")
    assert only == {"total": 0, "sets": []}


def test_list_sets_counts_each_print_never_any_print(client, cat, alice_mcp):
    # Owned only in reverse: not owned in the standard print, the default.
    add(client, cat["sprigatito"], "reverse")
    add(client, cat["fuecoco"])

    def svi(**arguments: object) -> tuple[int, int]:
        sets = alice_mcp.result("cards_list_sets", **arguments)["sets"]
        row = next(s for s in sets if s["set_code"] == "SVI")
        return row["completion_owned"], row["completion_total"]

    assert svi() == (1, 2)
    assert svi(prints=["reverse"]) == (1, 2)
    assert svi(prints=["standard", "reverse"]) == (2, 4)
    assert svi(every_print=True) == (2, 4)
    missing = alice_mcp.result("cards_set_missing", set_codes=["SVI"])
    assert [c["name"] for c in missing["cards"]] == ["Sprigatito"]


def test_list_sets_leaves_out_promos_energies_and_worlds(cat, alice_mcp):
    add_catalog_card(set_code="SVP", set_name="Promos Scarlet & Violet")
    add_catalog_card(set_code="SVE", set_name="Scarlet & Violet Energy")
    add_catalog_card(set_code="Energies", set_name="Energies", series="Energies")
    add_catalog_card(
        set_code="WC24",
        set_name="World Championships 2024",
        series="World Championships",
    )
    sets = alice_mcp.result("cards_list_sets")["sets"]
    assert [s["set_code"] for s in sets] == ["PAL", "SVI"]


def test_list_sets_cuts_by_rarity_not_card_count(client, alice_mcp):
    # The catalog's card_count counts the secret rares too.
    add_catalog_card(set_code="BLK", card_number="1", card_count=2)
    hyper = add_catalog_card(
        set_code="BLK", card_number="2", rarity="Hyper Rare", card_count=2
    )
    add(client, hyper)
    blk = alice_mcp.result("cards_list_sets")["sets"][0]
    assert (blk["completion_owned"], blk["completion_total"]) == (0, 1)
    every = alice_mcp.result("cards_list_sets", rarity=["Common", "Hyper Rare"])
    assert (
        every["sets"][0]["completion_owned"],
        every["sets"][0]["completion_total"],
    ) == (1, 2)


def test_list_sets_counts_incoming_by_default(client, cat, alice_mcp):
    plist = client.post(f"{URL}/purchase-lists", json={"name": "Order"}).json()
    r = client.post(
        f"{URL}/purchase-lists/{plist['id']}/cards", json={"catalog_id": cat["pikachu"]}
    )
    assert r.status_code == 201, r.text

    def pal(**arguments: object) -> int:
        sets = alice_mcp.result("cards_list_sets", **arguments)["sets"]
        return next(s for s in sets if s["set_code"] == "PAL")["completion_owned"]

    assert pal() == 1
    assert pal(include_incoming=False) == 0


def test_set_missing_in_order_with_incoming(client, cat, alice_mcp):
    add(client, cat["fuecoco"])
    plist = client.post(f"{URL}/purchase-lists", json={"name": "Order"}).json()
    r = client.post(
        f"{URL}/purchase-lists/{plist['id']}/cards", json={"catalog_id": cat["pikachu"]}
    )
    assert r.status_code == 201, r.text
    answer = alice_mcp.result("cards_set_missing", set_codes=["SVI", "PAL"])
    # PAL first (newer), then by number; Pikachu is incoming, so not missing;
    # the Special Illustration Rare is past the normal numbering.
    assert [(c["set_code"], c["number"]) for c in answer["cards"]] == [
        ("PAL", "58"),
        ("SVI", "1"),
    ]
    assert answer["cards"][1]["name_fr"] == "Poussacha"
    assert answer["cards"][1]["print"] == "standard"
    without = alice_mcp.result(
        "cards_set_missing", set_codes=["PAL"], include_incoming=False
    )
    assert [c["number"] for c in without["cards"]] == ["57", "58"]
    reverses = alice_mcp.result(
        "cards_set_missing", set_codes=["SVI"], prints=["reverse"]
    )
    assert {(c["number"], c["print"]) for c in reverses["cards"]} == {
        ("1", "reverse"),
        ("2", "reverse"),
    }
    both = alice_mcp.result(
        "cards_set_missing", set_codes=["SVI"], prints=["reverse", "standard"]
    )
    assert [(c["number"], c["print"]) for c in both["cards"]] == [
        ("1", "standard"),
        ("1", "reverse"),
        ("2", "reverse"),
    ]
    secret = alice_mcp.result(
        "cards_set_missing", set_codes=["SVI"], rarity=["Special Illustration Rare"]
    )
    assert [c["number"] for c in secret["cards"]] == ["3"]
    paged = alice_mcp.result(
        "cards_set_missing", set_codes=["SVI"], prints=["reverse"], page_size=1
    )
    assert paged["total"] == 2 and paged["next_page"] == 2


def test_set_missing_unknown_set(cat, alice_mcp):
    answer = alice_mcp.call("cards_set_missing", set_codes=["SVI", "XX"])["result"]
    assert answer["isError"] is True
    assert answer["content"][0]["text"].endswith(": Unknown set: XX")


def test_collection_history_matches_the_route(client, cat, alice_mcp):
    add(client, cat["sprigatito"])
    add(client, cat["sprigatito"], quantity=2)
    answer = alice_mcp.result("cards_collection_history", q="poussacha")
    route = client.get(f"{URL}/collection/history").json()
    assert answer["total"] == route["total"] == 2
    newest = answer["events"][0]
    assert newest["card_id"] == cat["sprigatito"]
    assert (newest["action"], newest["source"]) == ("increased", "manual")
    assert (newest["old_quantity"], newest["new_quantity"]) == (1, 3)
    assert newest["set_code"] == "SVI" and newest["print"] == "standard"
    first = answer["events"][1]
    assert (first["action"], first["old_quantity"]) == ("added", 0)


def test_list_filters(cat, alice_mcp):
    answer = alice_mcp.result("cards_list_filters")
    assert answer == {
        "series": ["Scarlet & Violet"],
        "rarities": ["Common", "Special Illustration Rare", "Uncommon"],
        "prints": ["standard", "reverse"],
        "supertypes": ["Pokémon", "Trainer"],
    }
    only = alice_mcp.result("cards_list_filters", kind="prints")
    assert only == {"prints": ["standard", "reverse"]}


def test_another_users_collection_is_never_seen(client, other_client, cat):
    add(client, cat["sprigatito"])
    own(client.user_id, cat["pikachu"])
    bob = Mcp(new_token(other_client, "bob@example.com", {"cards": "read"}))
    try:
        assert bob.result("cards_search_collection")["total"] == 0
        assert bob.result("cards_collection_history")["total"] == 0
        found = bob.result("cards_search_catalog", q="sprigatito")["cards"][0]
        assert "owned" not in found
        card = bob.result("cards_get_card", card_id=cat["sprigatito"])
        assert "owned" not in card
        svi = next(
            s for s in bob.result("cards_list_sets")["sets"] if s["set_code"] == "SVI"
        )
        assert svi["completion_owned"] == 0
        missing = bob.result("cards_set_missing", set_codes=["SVI"])
        assert missing["total"] == 2
    finally:
        bob.close()


def test_answers_have_no_null_and_match_their_output_schema(client, cat, alice_mcp):
    card = add(client, cat["sprigatito"])
    put_in_deck(make_deck(client.user_id), card["id"], 1)
    schemas = {
        t["name"]: t["outputSchema"]
        for t in alice_mcp.rpc("tools/list")["result"]["tools"]
    }
    calls = {
        "cards_search_catalog": {},
        "cards_get_card": {"card_id": cat["sprigatito"]},
        "cards_search_collection": {},
        "cards_list_sets": {},
        "cards_set_missing": {"set_codes": ["SVI", "PAL"]},
        "cards_collection_history": {},
        "cards_list_filters": {},
    }
    assert set(calls) == set(CARDS_TOOLS)
    for name, arguments in calls.items():
        answer = alice_mcp.call(name, **arguments)["result"]
        assert answer["isError"] is False, answer
        structured = answer["structuredContent"]
        assert not has_null(structured), name
        assert not has_null(json.loads(answer["content"][0]["text"])), name
        jsonschema.validate(structured, schemas[name])
