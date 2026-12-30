"""Media's MCP write tools, over the real `/mcp` route: the catalog search and
the add from a result. Only a `media: write` token sees them; they apply the
routes' rules and give the routes' refusals as tool errors."""

import json

import httpx2
import jsonschema
import pytest

from core.mcp_catalog import TOOLS
from tests.mcp_client import Mcp, new_token
from tests.media.conftest import BOOKS, URL, gb_book, gb_volume, tmdb_film
from tests.media.test_media_mcp import changed, has_null
from tests.media.test_media_webtoons import ANILIST, anilist_details, anilist_media

READ_TOOLS = [t.name for t in TOOLS if t.app == "media" and t.access == "read"]
WRITE_TOOLS = [t.name for t in TOOLS if t.app == "media" and t.access == "write"]
TMDB_SEARCH = "api.themoviedb.org/3/search/movie"


@pytest.fixture
def writer(client):
    session = Mcp(new_token(client, "alice@example.com", {"media": "write"}))
    yield session
    session.close()


def hit(result: dict) -> dict:
    """A `GET /search` result as media_search_catalog gives it."""
    keys = ("type", "external_id", "title", "year", "creators", "publisher")
    keys += ("language", "isbn", "library_entry_id", "library_status")
    return {k: result[k] for k in keys if result[k] is not None}


def test_a_write_token_lists_read_and_write_tools(writer):
    tools = {t["name"]: t for t in writer.rpc("tools/list")["result"]["tools"]}
    assert sorted(tools) == sorted(READ_TOOLS + WRITE_TOOLS)
    assert WRITE_TOOLS[:2] == ["media_search_catalog", "media_add_from_search"]
    for name in WRITE_TOOLS[:2]:
        assert tools[name]["annotations"]["readOnlyHint"] is False
        assert tools[name]["annotations"]["openWorldHint"] is True


def test_a_read_token_has_no_write_tool(client):
    reader = Mcp(new_token(client, "alice@example.com"))
    try:
        assert sorted(reader.tool_names()) == sorted(READ_TOOLS)
        for name in WRITE_TOOLS:
            error = reader.call(name, type="film", q="x")["error"]
            assert error["message"] == f"Unknown tool: {name}"
    finally:
        reader.close()


@pytest.mark.parametrize(
    "params",
    [
        {"type": "webtoon", "q": "tower"},
        {"type": "film", "q": "matrix"},
        {"type": "book", "q": "piranesi", "lang": "en", "page": 2},
        {"type": "book", "isbn": "978-1-5266-2244-0"},
    ],
)
def test_search_matches_the_route(client, web, add_manual, writer, params):
    web.json(ANILIST, {"data": {"Page": {"media": [anilist_media(1)]}}})
    web.json("api.themoviedb.org/3/movie/603/credits", {"crew": []})
    web.json(
        TMDB_SEARCH,
        {"results": [{"id": 603, "title": "The Matrix", "release_date": "1999"}]},
    )
    web.json(
        BOOKS,
        {"items": [gb_volume("vol-0001", publisher="Bloomsbury", language="en")]},
    )
    routed = client.get(f"{URL}/search", params=params).json()
    answer = writer.result("media_search_catalog", **params)
    assert answer == {"results": [hit(r) for r in routed]}
    assert routed


def test_search_says_what_is_in_the_library(client, web, writer):
    anilist_details(web, 1)
    added = writer.result(
        "media_add_from_search", type="webtoon", external_id="1", status="want"
    )
    web.json(ANILIST, {"data": {"Page": {"media": [anilist_media(1)]}}})
    [result] = writer.result("media_search_catalog", type="webtoon", q="t")["results"]
    assert result["library_entry_id"] == added["entry"]["id"]
    assert result["library_status"] == "want"


@pytest.mark.parametrize(
    "params, message",
    [
        ({"type": "webtoon", "q": "x", "page": 2}, "Only book searches have pages"),
        ({"type": "film", "isbn": "9781526622440"}, "Only book searches"),
        ({"type": "book", "isbn": "123"}, "Not a valid ISBN"),
        ({"type": "book"}, "Search text or ISBN required"),
    ],
)
def test_search_refusals_are_tool_errors(writer, params, message):
    answer = writer.call("media_search_catalog", **params)["result"]
    assert answer["isError"] is True
    assert message in answer["content"][0]["text"]


def test_add_a_webtoon_in_progress(client, web, writer):
    anilist_details(web, 85143, chapters=120)
    answer = writer.result(
        "media_add_from_search",
        type="webtoon",
        external_id="85143",
        status="in_progress",
    )
    assert answer["created"] is True
    entry = answer["entry"]
    assert entry["status"] == "in_progress" and entry["current_chapter"] == 0
    assert entry["chapter_count"] == 120
    routed = client.get(f"{URL}/library/{entry['id']}").json()
    assert entry == changed(routed)
    assert "synopsis" in routed["item"] and routed["item"]["synopsis"]


def test_adding_twice_returns_the_existing_entry(client, web, writer):
    tmdb_film(web, 603)
    first = writer.result("media_add_from_search", type="film", external_id="603")
    again = writer.result(
        "media_add_from_search", type="film", external_id="603", status="done"
    )
    assert again == {"created": False, "entry": first["entry"]}
    assert len(client.get(f"{URL}/library").json()) == 1


def test_add_an_owned_book_to_a_series_read_on_an_unknown_date(client, web, writer):
    series = client.post(f"{URL}/series", json={"name": "Piranesi"}).json()
    gb_book(web, "vol-0001")
    entry = writer.result(
        "media_add_from_search",
        type="book",
        external_id="vol-0001",
        status="done",
        undated=True,
        owned=True,
        series_id=series["id"],
        series_volume=1,
    )["entry"]
    assert entry["owned"] is True and entry["series_name"] == "Piranesi"
    assert entry["series_volume"] == 1
    assert ["viewed_on" in v for v in entry["viewings"]] == [False]


@pytest.mark.parametrize(
    "args, message",
    [
        ({"type": "webtoon", "owned": True}, "Only books can be owned"),
        ({"type": "film", "series_volume": 2}, "Only books can be in a series"),
        ({"type": "book", "undated": True}, "undated is only for a finished read"),
    ],
)
def test_add_refusals_are_tool_errors(client, web, writer, args, message):
    answer = writer.call("media_add_from_search", external_id="1", **args)["result"]
    assert answer["isError"] is True
    assert answer["content"][0]["text"].endswith(message)
    assert client.get(f"{URL}/library").json() == []
    assert web.requests == []


def test_another_users_series_is_not_found(client, other_client, web, writer):
    bobs = other_client.post(f"{URL}/series", json={"name": "Bob's"}).json()
    answer = writer.call(
        "media_add_from_search",
        type="book",
        external_id="vol-0001",
        series_id=bobs["id"],
    )["result"]
    assert answer["isError"] is True
    assert answer["content"][0]["text"].endswith("No such series in your library")
    assert client.get(f"{URL}/library").json() == []
    assert web.requests == []


def test_a_source_failure_is_a_tool_error(client, writer):
    answer = writer.call("media_add_from_search", type="webtoon", external_id="abc")[
        "result"
    ]
    assert answer["isError"] is True
    assert client.get(f"{URL}/library").json() == []


def test_write_answers_have_no_null_and_match_their_output_schema(web, writer):
    schemas = {
        t["name"]: t["outputSchema"]
        for t in writer.rpc("tools/list")["result"]["tools"]
    }
    # AniList answers searches and details at the same URL: one at a time.
    calls = [
        ("media_search_catalog", {"type": "webtoon", "q": "tower"}),
        ("media_add_from_search", {"type": "webtoon", "external_id": "1"}),
    ]
    assert [name for name, _ in calls] == WRITE_TOOLS[:2]
    for name, arguments in calls:
        if name == "media_search_catalog":
            web.json(ANILIST, {"data": {"Page": {"media": [anilist_media(1)]}}})
        else:
            anilist_details(web, 1)
        answer = writer.call(name, **arguments)["result"]
        structured = answer["structuredContent"]
        assert not has_null(structured), name
        assert not has_null(json.loads(answer["content"][0]["text"])), name
        jsonschema.validate(structured, schemas[name])


def test_an_unknown_id_is_a_plain_tool_error(client, web, writer):
    web.routes["api.themoviedb.org/3/movie/999999999999"] = httpx2.Response(404)
    message = writer.call(
        "media_add_from_search", type="film", external_id="999999999999"
    )["result"]["content"][0]["text"]
    assert message.endswith("No film 999999999999 on TMDB")
    assert "themoviedb.org" not in message and "mozilla" not in message
    assert client.get(f"{URL}/library").json() == []


def test_write_answers_leave_the_synopses_out(client, web, writer):
    anilist_details(web, 85143)
    entry = writer.result("media_add_from_search", type="webtoon", external_id="85143")[
        "entry"
    ]
    assert not {"synopsis", "synopsis_fr"} & entry.keys()
    assert writer.result("media_get_entry", entry_id=entry["id"])["synopsis"]
