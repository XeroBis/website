"""Media's MCP edit tools, over the real `/mcp` route with a `media: write`
token: they change what the matching routes change, and a refusal is a tool
error with the route's message that leaves the library as it was."""

import json

import jsonschema
import pytest

from core.mcp_catalog import TOOLS
from tests.mcp_client import Mcp, new_token
from tests.media.conftest import URL
from tests.media.test_media_mcp import changed, has_null

EDIT_TOOLS = [
    "media_update_entry",
    "media_entry_action",
    "media_add_viewing",
    "media_update_viewing",
    "media_create_series",
    "media_rename_series",
    "media_edit_book_details",
]


@pytest.fixture
def writer(client):
    session = Mcp(new_token(client, "alice@example.com", {"media": "write"}))
    yield session
    session.close()


def refused(mcp: Mcp, name: str, /, **arguments) -> str:
    """The message of a tool error (the SDK prefixes it with the tool name)."""
    answer = mcp.call(name, **arguments)["result"]
    assert answer["isError"] is True, answer
    return answer["content"][0]["text"]


def routed(client, entry_id: int) -> dict:
    return changed(client.get(f"{URL}/library/{entry_id}").json())


def test_edit_tools_are_write_tools_on_the_users_data(writer):
    catalog = {t.name: t for t in TOOLS}
    tools = {t["name"]: t for t in writer.rpc("tools/list")["result"]["tools"]}
    for name in EDIT_TOOLS:
        assert catalog[name].access == "write"
        assert tools[name]["annotations"]["readOnlyHint"] is False
        assert tools[name]["annotations"]["openWorldHint"] is False


def test_a_read_token_cannot_edit(client, add_manual):
    book = add_manual(title="Dune")
    reader = Mcp(new_token(client, "alice@example.com"))
    try:
        error = reader.call("media_update_entry", entry_id=book["id"], rating=9)
        assert error["error"]["message"] == "Unknown tool: media_update_entry"
    finally:
        reader.close()
    assert client.get(f"{URL}/library/{book['id']}").json()["rating"] is None


def test_set_and_clear_rating_and_notes(client, add_manual, writer):
    book = add_manual(title="Dune")
    answer = writer.result(
        "media_update_entry", entry_id=book["id"], rating=8, notes=" Long. "
    )
    assert answer["rating"] == 8 and answer["notes"] == "Long."
    assert answer == routed(client, book["id"])
    cleared = writer.result(
        "media_update_entry", entry_id=book["id"], clear=["rating", "notes"]
    )
    assert "rating" not in cleared and "notes" not in cleared
    assert cleared == routed(client, book["id"])


def test_owned_is_for_books_only(client, add_manual, writer):
    book = add_manual(title="Dune")
    film = add_manual(type="film", title="Arrival")
    assert writer.result("media_update_entry", entry_id=book["id"], owned=True)["owned"]
    assert not writer.result("media_update_entry", entry_id=book["id"], owned=False)[
        "owned"
    ]
    message = refused(writer, "media_update_entry", entry_id=film["id"], owned=True)
    assert message.endswith("Only books can be owned")
    assert client.get(f"{URL}/library/{film['id']}").json()["owned"] is False


def test_series_progress_and_webtoon_chapter(client, add_manual, writer):
    show = add_manual(type="series", title="Severance")
    webtoon = add_manual(type="webtoon", title="Tower of God", status="in_progress")
    book = add_manual(title="Dune")

    answer = writer.result(
        "media_add_viewing",
        entry_id=show["id"],
        undated=True,
        episodes=[{"season": 2, "episode": 3}],
        with_earlier=True,
    )
    assert (answer["current_season"], answer["current_episode"]) == (2, 3)
    assert len(answer["viewings"]) == 3
    answer = writer.result(
        "media_entry_action", entry_id=show["id"], action="next_episode"
    )
    assert answer["current_episode"] == 4

    writer.result(
        "media_add_viewing",
        entry_id=webtoon["id"],
        viewed_on="2026-01-02",
        chapter=41,
    )
    answer = writer.result(
        "media_entry_action", entry_id=webtoon["id"], action="next_chapter"
    )
    assert answer["current_chapter"] == 42 and answer == routed(client, webtoon["id"])

    message = refused(
        writer, "media_add_viewing", entry_id=book["id"], undated=True, chapter=3
    )
    assert message.endswith("The chapter is for webtoons only")
    message = refused(
        writer, "media_entry_action", entry_id=book["id"], action="next_chapter"
    )
    assert message.endswith("+1 chapter is only for webtoons")


def test_next_chapter_needs_the_webtoon_started(client, add_manual, writer):
    webtoon = add_manual(type="webtoon", title="Tower of God")
    message = refused(
        writer, "media_entry_action", entry_id=webtoon["id"], action="next_chapter"
    )
    assert message.endswith("Start the webtoon first")
    assert (
        client.get(f"{URL}/library/{webtoon['id']}").json()["current_chapter"] is None
    )


def test_start_finish_drop_resume_and_read_again(client, add_manual, writer):
    book = add_manual(title="Dune")

    def act(action: str, **args) -> dict:
        return writer.result(
            "media_entry_action", entry_id=book["id"], action=action, **args
        )

    assert act("start")["status"] == "in_progress"
    assert act("drop")["status"] == "dropped"
    resumed = act("start")
    assert resumed["status"] == "in_progress" and resumed["viewings"] == []
    done = act("finish", undated=True)
    assert done["status"] == "done" and "viewed_on" not in done["viewings"][0]
    again = act("start")
    assert again["status"] == "in_progress" and len(again["viewings"]) == 1
    finished = act("finish")
    assert ["viewed_on" in v for v in finished["viewings"]] == [True, False]
    assert finished == routed(client, book["id"])

    message = refused(writer, "media_entry_action", entry_id=book["id"], action="drop")
    assert message.endswith("Only a wanted or in-progress item can be dropped")
    message = refused(
        writer, "media_entry_action", entry_id=book["id"], action="finish"
    )
    assert message.endswith("Already done")
    assert client.get(f"{URL}/library/{book['id']}").json()["status"] == "done"


def test_add_and_change_a_date(client, add_manual, writer):
    book = add_manual(title="Dune")

    def update(**args) -> list[dict]:
        return writer.result("media_update_viewing", entry_id=book["id"], **args)[
            "viewings"
        ]

    answer = writer.result(
        "media_add_viewing", entry_id=book["id"], viewed_on="2026-01-20"
    )
    assert answer == routed(client, book["id"])
    [viewing] = answer["viewings"]
    assert viewing == {"id": viewing["id"], "viewed_on": "2026-01-20"}
    moved = update(viewing_id=viewing["id"], viewed_on="2026-01-25")
    assert moved == [{"id": viewing["id"], "viewed_on": "2026-01-25"}]
    assert update(viewing_id=viewing["id"], undated=True) == [{"id": viewing["id"]}]


def test_an_unknown_viewing_is_refused(client, add_manual, writer):
    book = add_manual(title="Dune")
    message = refused(
        writer,
        "media_update_viewing",
        entry_id=book["id"],
        viewing_id=999999,
        undated=True,
    )
    assert message.endswith("No such viewing on this entry")


def test_create_rename_and_file_books_in_a_series(client, add_manual, writer):
    book = add_manual(title="Dune")
    series = writer.result("media_create_series", name="Dune")
    assert series == {
        "id": series["id"],
        "name": "Dune",
        "volumes": 0,
        "read": 0,
        "owned": 0,
    }
    filed = writer.result(
        "media_update_entry",
        entry_id=book["id"],
        series_id=series["id"],
        series_volume=1,
    )
    assert filed["series_name"] == "Dune" and filed["series_volume"] == 1
    renamed = writer.result(
        "media_rename_series", series_id=series["id"], name="Arrakis"
    )
    assert renamed["name"] == "Arrakis" and renamed["volumes"] == 1
    assert [e["id"] for e in renamed["entries"]] == [book["id"]]
    out = writer.result("media_update_entry", entry_id=book["id"], clear=["series"])
    assert "series_id" not in out and "series_volume" not in out

    message = refused(writer, "media_create_series", name="arrakis")
    assert message.endswith("You already have a series with that name")
    assert len(client.get(f"{URL}/series").json()) == 1


def test_edit_book_details_changes_only_what_is_given(client, add_manual, writer):
    book = add_manual(title="Dune", creators="Frank Herbert", year=1965)
    answer = writer.result(
        "media_edit_book_details",
        entry_id=book["id"],
        title="Dune (1965)",
        genres=["SF"],
    )
    assert answer["title"] == "Dune (1965)" and answer["genres"] == ["SF"]
    assert answer["creators"] == "Frank Herbert" and answer["year"] == 1965
    cleared = writer.result("media_edit_book_details", entry_id=book["id"], creators="")
    assert "creators" not in cleared
    assert cleared == routed(client, book["id"])

    message = refused(writer, "media_edit_book_details", entry_id=book["id"], isbn="1")
    assert message.endswith("Not a valid ISBN")
    film = add_manual(type="film", title="Arrival")
    message = refused(writer, "media_edit_book_details", entry_id=film["id"], title="X")
    assert message.endswith("Only a book's details can be edited")


def test_another_users_entry_or_series_is_not_found(
    client, other_client, media_client, writer
):
    entry = other_client.post(
        f"{URL}/library/manual", json={"type": "book", "title": "Bob's"}
    ).json()
    series = other_client.post(f"{URL}/series", json={"name": "Bob's"}).json()
    entry_calls = [
        ("media_update_entry", {"rating": 1}),
        ("media_entry_action", {"action": "start"}),
        ("media_add_viewing", {"viewed_on": "2026-01-01"}),
        ("media_edit_book_details", {"title": "Mine"}),
    ]
    for name, args in entry_calls:
        message = refused(writer, name, entry_id=entry["id"], **args)
        assert message.endswith("No such entry in your library"), name
    message = refused(
        writer, "media_rename_series", series_id=series["id"], name="Mine"
    )
    assert message.endswith("No such series in your library")

    theirs = other_client.get(f"{URL}/library/{entry['id']}").json()
    assert theirs["status"] == "want" and theirs["rating"] is None
    assert theirs["viewings"] == [] and theirs["item"]["title"] == "Bob's"
    assert other_client.get(f"{URL}/series").json()[0]["name"] == "Bob's"


def test_edit_answers_have_no_null_and_match_their_output_schema(
    client, add_manual, writer
):
    schemas = {
        t["name"]: t["outputSchema"]
        for t in writer.rpc("tools/list")["result"]["tools"]
    }
    book = add_manual(title="Dune")
    series = writer.result("media_create_series", name="Dune")
    viewing = writer.result(
        "media_add_viewing", entry_id=book["id"], viewed_on="2026-01-01"
    )["viewings"][0]
    calls = [
        ("media_update_entry", {"entry_id": book["id"], "rating": 7}),
        ("media_entry_action", {"entry_id": book["id"], "action": "start"}),
        ("media_add_viewing", {"entry_id": book["id"], "viewed_on": "2025-05-01"}),
        (
            "media_update_viewing",
            {"entry_id": book["id"], "viewing_id": viewing["id"], "undated": True},
        ),
        ("media_create_series", {"name": "Foundation"}),
        ("media_rename_series", {"series_id": series["id"], "name": "Arrakis"}),
        ("media_edit_book_details", {"entry_id": book["id"], "year": 1965}),
    ]
    assert [name for name, _ in calls] == EDIT_TOOLS
    for name, arguments in calls:
        answer = writer.call(name, **arguments)["result"]
        assert answer["isError"] is False, answer
        structured = answer["structuredContent"]
        assert not has_null(structured), name
        assert not has_null(json.loads(answer["content"][0]["text"])), name
        jsonschema.validate(structured, schemas[name])


@pytest.mark.parametrize(
    "tool, args, message",
    [
        (
            "media_update_entry",
            {"rating": 5, "clear": ["rating"]},
            "Give rating or clear it, not both",
        ),
        (
            "media_update_entry",
            {"notes": "x", "clear": ["notes"]},
            "Give notes or clear it, not both",
        ),
        (
            "media_update_entry",
            {"series_volume": 2, "clear": ["series"]},
            "Give series or clear it, not both",
        ),
        (
            "media_add_viewing",
            {"viewed_on": "2026-01-01", "undated": True},
            "Give viewed_on, or undated if the date is unknown",
        ),
        (
            "media_add_viewing",
            {},
            "Give viewed_on, or undated if the date is unknown",
        ),
    ],
)
def test_contradictory_arguments_are_refused(
    client, add_manual, writer, tool, args, message
):
    book = add_manual(title="Dune")
    url = f"{URL}/library/{book['id']}"
    assert client.patch(url, json={"rating": 7, "notes": "Kept."}).status_code == 200
    assert refused(writer, tool, entry_id=book["id"], **args).endswith(message)
    stored = client.get(url).json()
    assert (stored["rating"], stored["notes"], stored["viewings"]) == (7, "Kept.", [])


def test_clearing_a_series_and_its_volume_together_is_fine(client, add_manual, writer):
    series = writer.result("media_create_series", name="Dune")
    book = add_manual(title="Dune", series_id=series["id"], series_volume=1)
    out = writer.result(
        "media_update_entry", entry_id=book["id"], clear=["series", "series_volume"]
    )
    assert "series_id" not in out and "series_volume" not in out


def test_an_episode_past_the_season_is_a_tool_error(client, add_series, writer):
    show = add_series([10, 10])
    text = refused(
        writer,
        "media_add_viewing",
        entry_id=show["id"],
        undated=True,
        episodes=[{"season": 2, "episode": 15}],
    )
    assert text.endswith("Season 2 has 10 episodes")


def test_a_future_read_is_a_tool_error(client, add_manual, writer):
    book = add_manual(title="Dune")
    text = refused(
        writer, "media_add_viewing", entry_id=book["id"], viewed_on="2030-01-01"
    )
    assert text.endswith("A read or watch can't be in the future")
    assert client.get(f"{URL}/library/{book['id']}").json()["last_viewed_on"] is None


def test_answers_skip_fields_that_say_nothing(client, add_manual, writer):
    """No `owned` off books (they can't be), no part, run or unknown date."""
    webtoon = add_manual(type="webtoon", title="Tower of God")
    answer = writer.result(
        "media_add_viewing", entry_id=webtoon["id"], viewed_on="2026-01-01", chapter=2
    )
    assert "owned" not in answer
    [viewing] = answer["viewings"]
    assert viewing == {"id": viewing["id"], "viewed_on": "2026-01-01", "chapter": 2}
