"""Media's MCP tools, called over the real `/mcp` route with a bearer token:
the same data as `/api/media` (in compact form, the library in pages, without
null fields), only ever the caller's library."""

import json

import jsonschema
import pytest
from fastapi.testclient import TestClient

import app
from core import database
from core.mcp_catalog import TOOLS
from core.models import User, UserApp
from tests.conftest import csrf
from tests.media.conftest import URL

# A `media: read` token sees these; write tools: test_media_mcp_write.py.
MEDIA_TOOLS = [t.name for t in TOOLS if t.app == "media" and t.access == "read"]


def grant_mcp(email: str) -> None:
    with database.SessionLocal() as db:
        user = db.query(User).filter(User.email == email).one()
        user.app_grants.append(UserApp(app="mcp"))
        db.commit()


def new_token(client: TestClient, email: str, scopes=None) -> str:
    grant_mcp(email)
    r = client.post(
        "/api/auth/mcp/tokens",
        json={"label": "test", "scopes": scopes or {"media": "read"}},
        headers=csrf(client),
    )
    assert r.status_code == 201
    return r.json()["token"]


class Mcp:
    """A bare JSON-RPC client of `/mcp` (stateless: no handshake needed)."""

    def __init__(self, token: str) -> None:
        self.http = TestClient(app.app)
        self.http.__enter__()
        self.headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "application/json, text/event-stream",
        }

    def rpc(self, method: str, params: dict | None = None) -> dict:
        r = self.http.post(
            "/mcp",
            json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
            headers=self.headers,
        )
        assert r.status_code == 200, r.text
        return r.json()

    def tool_names(self) -> list[str]:
        return [t["name"] for t in self.rpc("tools/list")["result"]["tools"]]

    def call(self, name: str, /, **arguments) -> dict:
        return self.rpc("tools/call", {"name": name, "arguments": arguments})

    def result(self, name: str, /, **arguments) -> dict:
        answer = self.call(name, **arguments)["result"]
        assert answer["isError"] is False, answer
        return answer["structuredContent"]

    def close(self) -> None:
        self.http.__exit__(None, None, None)


@pytest.fixture
def alice_mcp(client):
    session = Mcp(new_token(client, "alice@example.com"))
    yield session
    session.close()


@pytest.fixture
def shelf(client, add_manual) -> dict:
    """Alice's library: a book in a series, a film and a series."""
    series = client.post(f"{URL}/series", json={"name": "Dune"}).json()
    book = add_manual(
        title="Dune", genres=["SF"], owned=True, series_id=series["id"], status="done"
    )
    film = add_manual(type="film", title="Arrival", year=2016, genres=["Drama"])
    add_manual(type="series", title="Severance", status="in_progress")
    return {"series": series, "book": book, "film": film}


def test_media_tools_are_listed_read_only(alice_mcp):
    tools = alice_mcp.rpc("tools/list")["result"]["tools"]
    assert [t["name"] for t in tools] == MEDIA_TOOLS
    for tool in tools:
        assert tool["annotations"]["readOnlyHint"] is True
        assert tool["annotations"]["openWorldHint"] is False


def without_nulls(answer: dict) -> dict:
    return {key: value for key, value in answer.items() if value is not None}


def compact(entry: dict) -> dict:
    """An `/api/media` entry as the MCP lists give it."""
    item = entry["item"]
    return without_nulls(
        {
            "id": entry["id"],
            "type": item["type"],
            "title": item["title"],
            "title_fr": item["title_fr"],
            "original_title": item["original_title"],
            "year": item["year"],
            "creators": item["creators"],
            "genres": item["genres"],
            "status": entry["status"],
            "rating": entry["rating"],
            # Books only.
            "owned": entry["owned"] if item["type"] == "book" else None,
            "series_id": entry["series_id"],
            "series_name": entry["series_name"],
            "series_volume": entry["series_volume"],
            "current_season": entry["current_season"],
            "current_episode": entry["current_episode"],
            "current_chapter": entry["current_chapter"],
            "progress": entry["progress"],
            "added_on": entry["added_at"][:10],
            "last_finished_on": entry["last_finished_on"],
        }
    )


def full(entry: dict) -> dict:
    """An `/api/media/library/{id}` entry as media_get_entry gives it."""
    item = entry["item"]
    return without_nulls(
        {
            **compact(entry),
            **{k: item[k] for k in ("synopsis", "synopsis_fr", "runtime_minutes")},
            **{k: item[k] for k in ("isbn", "season_episode_counts", "chapter_count")},
            "notes": entry["notes"],
            "sessions": [
                without_nulls(
                    {k: s[k] for k in ("id", "started_on", "finished_on")}
                    # Only when true.
                    | {"undated": s["undated"] or None}
                )
                for s in entry["sessions"]
            ],
        }
    )


def changed(entry: dict) -> dict:
    """An `/api/media/library/{id}` entry as a write tool gives it: no
    synopses."""
    return {k: v for k, v in full(entry).items() if not k.startswith("synopsis")}


def page(entries: list[dict], offset: int = 0, next_offset: int | None = None):
    return without_nulls(
        {
            "total": len(entries),
            "offset": offset,
            "next_offset": next_offset,
            "entries": [compact(e) for e in entries[offset:][:25]],
        }
    )


@pytest.mark.parametrize(
    "params",
    [
        {},
        {"shelf": "books"},
        {"type": "film"},
        {"status": "in_progress"},
        {"owned": True},
        {"genre": "SF"},
        {"q": "arr"},
        {"sort": "title"},
    ],
)
def test_list_library_matches_the_route(client, shelf, alice_mcp, params):
    routed = client.get(f"{URL}/library", params=params).json()
    assert alice_mcp.result("media_list_library", **params) == page(routed)


def test_list_library_is_paged(client, shelf, alice_mcp):
    routed = client.get(f"{URL}/library", params={"sort": "title"}).json()
    first = alice_mcp.result("media_list_library", sort="title", limit=2)
    assert first["total"] == 3 and first["next_offset"] == 2
    assert first["entries"] == [compact(e) for e in routed[:2]]
    last = alice_mcp.result("media_list_library", sort="title", limit=2, offset=2)
    assert last == page(routed, offset=2)
    beyond = alice_mcp.result("media_list_library", offset=10)
    assert beyond == {"total": 3, "offset": 10, "entries": []}


def test_list_library_never_answers_more_than_a_page(client, add_manual, alice_mcp):
    for n in range(30):
        add_manual(type="film", title=f"Film {n}")
    page = alice_mcp.result("media_list_library")
    assert page["total"] == 30 and len(page["entries"]) == 25
    assert page["next_offset"] == 25
    answer = alice_mcp.call("media_list_library", limit=101)["result"]
    assert answer["isError"] is True


def test_reads_match_the_routes(client, shelf, alice_mcp):
    entry_id, series_id = shelf["book"]["id"], shelf["series"]["id"]
    assert alice_mcp.result("media_get_entry", entry_id=entry_id) == full(
        client.get(f"{URL}/library/{entry_id}").json()
    )
    routed = client.get(f"{URL}/series/{series_id}").json()
    counts = {k: routed[k] for k in ("id", "name", "volumes", "read", "owned")}
    assert alice_mcp.result("media_get_series", series_id=series_id) == {
        **counts,
        "entries": [compact(e) for e in routed["entries"]],
    }
    assert alice_mcp.result("media_list_series") == {"total": 1, "series": [counts]}
    assert alice_mcp.result("media_list_genres") == {
        "total": 2,
        "genres": ["Drama", "SF"],
    }
    assert alice_mcp.result("media_list_genres", shelf="books") == {
        "total": 1,
        "genres": ["SF"],
    }


def ref(entry: dict) -> dict:
    """A journal event's entry: only what names it."""
    item = entry["item"]
    return without_nulls(
        {
            "id": entry["id"],
            "type": item["type"],
            "title": item["title"],
            "rating": entry["rating"],
        }
    )


def test_journal_matches_the_route(client, shelf, alice_mcp):
    book, film = shelf["book"]["id"], shelf["film"]["id"]
    for entry_id, body in [
        (book, {"started_on": "2026-10-28", "finished_on": "2026-11-03"}),
        (film, {"finished_on": "2026-11-05"}),
    ]:
        r = client.post(f"{URL}/library/{entry_id}/sessions", json=body)
        assert r.status_code == 201, r.text
    for params in [{"year": 2026}, {"year": 2026, "month": 11, "type": "film"}]:
        routed = client.get(f"{URL}/journal", params=params).json()
        answer = alice_mcp.result("media_journal", **params)
        assert answer["events"] == [
            {"date": e["date"], "event": e["event"], "entry": ref(e["entry"])}
            for e in routed
        ]
    finishes = [
        e["entry"]["item"]["type"]
        for e in client.get(f"{URL}/journal", params={"year": 2026}).json()
        if e["event"] == "finished"
    ]
    assert alice_mcp.result("media_journal", year=2026)["finished"] == {
        t: finishes.count(t) for t in ("book", "film", "series", "webtoon")
    }
    assert finishes.count("film") == 1
    assert alice_mcp.result("media_journal", year=2025)["events"] == []


def test_results_also_come_as_text(shelf, alice_mcp):
    answer = alice_mcp.call("media_list_genres")["result"]
    assert [block["type"] for block in answer["content"]] == ["text"]
    assert json.loads(answer["content"][0]["text"]) == answer["structuredContent"]


def has_null(value) -> bool:
    if isinstance(value, dict):
        return any(v is None or has_null(v) for v in value.values())
    if isinstance(value, list):
        return any(v is None or has_null(v) for v in value)
    return False


def test_answers_have_no_null_and_match_their_output_schema(client, shelf, alice_mcp):
    """What a strict client checks: an answer without its null fields still
    matches the tool's output schema."""
    r = client.post(
        f"{URL}/library/{shelf['book']['id']}/sessions",
        json={"finished_on": "2026-11-03"},
    )
    assert r.status_code == 201, r.text
    schemas = {
        t["name"]: t["outputSchema"]
        for t in alice_mcp.rpc("tools/list")["result"]["tools"]
    }
    calls = {
        "media_list_library": {},
        "media_get_entry": {"entry_id": shelf["film"]["id"]},
        "media_list_genres": {},
        "media_list_series": {},
        "media_get_series": {"series_id": shelf["series"]["id"]},
        "media_journal": {"year": 2026},
    }
    assert set(calls) == set(MEDIA_TOOLS)
    for name, arguments in calls.items():
        answer = alice_mcp.call(name, **arguments)["result"]
        structured = answer["structuredContent"]
        assert not has_null(structured), name
        assert not has_null(json.loads(answer["content"][0]["text"])), name
        jsonschema.validate(structured, schemas[name])


def test_another_users_library_is_never_seen(shelf, other_client, media_client):
    bob = Mcp(new_token(other_client, "bob@example.com"))
    try:
        assert bob.result("media_list_library")["total"] == 0
        assert bob.result("media_journal", year=2026)["events"] == []
        assert bob.result("media_list_series") == {"total": 0, "series": []}
        for name, args in [
            ("media_get_entry", {"entry_id": shelf["book"]["id"]}),
            ("media_get_series", {"series_id": shelf["series"]["id"]}),
        ]:
            answer = bob.call(name, **args)["result"]
            assert answer["isError"] is True
            assert "No such" in answer["content"][0]["text"]
    finally:
        bob.close()


def test_invalid_arguments_are_a_tool_error(alice_mcp):
    answer = alice_mcp.call("media_list_library", status="maybe")["result"]
    assert answer["isError"] is True
