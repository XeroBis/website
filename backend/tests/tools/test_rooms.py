"""Room planner: rooms, layouts, custom furniture, validation and scoping."""

import pytest
from fastapi.testclient import TestClient

import app
from core.security import CSRF_COOKIE
from tests.conftest import login, make_user

URL = "/api/tools"

RECTS = [{"x": 0, "y": 0, "w": 400, "d": 350}, {"x": 400, "y": 150, "w": 220, "d": 200}]
BOX = {"x": 0, "y": 0, "z": 0, "w": 120, "d": 60, "h": 75, "color": "#E0AF68"}
ITEM = {"id": 1, "name": "Desk", "x": 320, "y": 40, "z": 0, "rot": 180, "boxes": [BOX]}
DOOR = {
    "kind": "door",
    "vertical": False,
    "c": 0,
    "n": -1,
    "at": 50,
    "w": 80,
    "opens": "in",
    "hinge": "left",
}
WINDOW = {
    "kind": "window",
    "vertical": True,
    "c": 0,
    "n": -1,
    "at": 100,
    "w": 120,
    "sill": 90,
    "h": 120,
}
ROOM = {"name": " Bedroom ", "height": 250, "rects": RECTS}


def _client(email: str, apps=("tools",)) -> TestClient:
    make_user(email=email, apps=apps)
    c = TestClient(app.app)
    c.__enter__()
    assert login(c, email=email).status_code == 200
    c.headers["x-csrf-token"] = c.cookies.get(CSRF_COOKIE)
    return c


@pytest.fixture
def client():
    c = _client("alice@example.com")
    yield c
    c.__exit__(None, None, None)


@pytest.fixture
def other():
    c = _client("bob@example.com")
    yield c
    c.__exit__(None, None, None)


def _room(client, **changes) -> dict:
    r = client.post(f"{URL}/rooms", json={**ROOM, **changes})
    assert r.status_code == 201, r.text
    return r.json()


def test_needs_the_tools_app():
    c = _client("carol@example.com", apps=("media",))
    try:
        assert c.get(f"{URL}/rooms").status_code == 403
        assert c.get(f"{URL}/furniture").status_code == 403
    finally:
        c.__exit__(None, None, None)
    with TestClient(app.app) as anon:
        assert anon.get(f"{URL}/rooms").status_code == 401
        assert anon.get(f"{URL}/furniture").status_code == 401


def test_writes_need_the_csrf_header(client):
    room = _room(client)
    piece = client.post(f"{URL}/furniture", json={"name": "Desk", "boxes": [BOX]})
    rid, lid, fid = room["id"], room["layouts"][0]["id"], piece.json()["id"]
    del client.headers["x-csrf-token"]
    writes = [
        ("post", f"{URL}/rooms", ROOM),
        ("patch", f"{URL}/rooms/{rid}", {"name": "x"}),
        ("post", f"{URL}/rooms/{rid}/duplicate", None),
        ("post", f"{URL}/rooms/{rid}/layouts", {"name": "x"}),
        ("patch", f"{URL}/rooms/{rid}/layouts/{lid}", {"name": "x"}),
        ("delete", f"{URL}/rooms/{rid}/layouts/{lid}", None),
        ("delete", f"{URL}/rooms/{rid}", None),
        ("post", f"{URL}/furniture", {"name": "x", "boxes": [BOX]}),
        (
            "post",
            f"{URL}/furniture/import",
            {"pieces": [{"name": "x", "boxes": [BOX]}]},
        ),
        ("patch", f"{URL}/furniture/{fid}", {"name": "x"}),
        ("delete", f"{URL}/furniture/{fid}", None),
    ]
    for method, url, body in writes:
        kwargs = {} if body is None else {"json": body}
        assert client.request(method, url, **kwargs).status_code == 403, url
    assert client.get(f"{URL}/rooms/{rid}").json()["name"] == "Bedroom"


def test_a_new_room_starts_with_one_empty_layout(client):
    room = _room(client)
    assert room["name"] == "Bedroom"
    assert room["height"] == 250
    assert room["rects"] == RECTS
    assert room["openings"] == []
    assert [(lay["name"], lay["items"]) for lay in room["layouts"]] == [
        ("Layout 1", [])
    ]
    assert client.get(f"{URL}/rooms/{room['id']}").json() == room


def test_a_room_can_be_created_with_its_layouts(client):
    room = _room(
        client,
        layouts=[{"name": "Now", "items": [ITEM]}, {"name": "Idea", "items": []}],
    )
    now, idea = room["layouts"]
    assert (now["name"], idea["name"]) == ("Now", "Idea")
    item = now["items"][0]
    assert item["boxes"][0]["color"] == "#e0af68"
    assert item["furniture_id"] is None


def test_rooms_are_listed_last_changed_first_without_items(client):
    first = _room(client, name="First")
    second = _room(client, name="Second")
    layout = first["layouts"][0]["id"]
    client.patch(f"{URL}/rooms/{first['id']}/layouts/{layout}", json={"items": [ITEM]})
    rooms = client.get(f"{URL}/rooms").json()
    assert [r["name"] for r in rooms] == ["First", "Second"]
    assert rooms[0]["layouts"] == [{"id": layout, "name": "Layout 1"}]
    assert second["id"] == rooms[1]["id"]


def test_edit_a_room(client):
    room = _room(client)
    r = client.patch(
        f"{URL}/rooms/{room['id']}",
        json={"name": "Office", "height": 260, "rects": RECTS[:1]},
    )
    assert r.status_code == 200, r.text
    assert (r.json()["name"], r.json()["height"], r.json()["rects"]) == (
        "Office",
        260,
        RECTS[:1],
    )
    # Only the fields sent change.
    r = client.patch(f"{URL}/rooms/{room['id']}", json={"height": 240})
    assert (r.json()["name"], r.json()["height"]) == ("Office", 240)
    assert (
        client.patch(f"{URL}/rooms/{room['id']}", json={"name": None}).status_code
        == 422
    )


def test_duplicate_a_room_copies_its_layouts(client):
    room = _room(
        client, openings=[DOOR, WINDOW], layouts=[{"name": "Now", "items": [ITEM]}]
    )
    r = client.post(f"{URL}/rooms/{room['id']}/duplicate")
    assert r.status_code == 201, r.text
    copy = r.json()
    assert copy["id"] != room["id"]
    assert copy["name"] == "Bedroom (copy)"
    assert copy["rects"] == room["rects"]
    assert copy["openings"] == [DOOR, WINDOW]
    assert [(lay["name"], lay["items"]) for lay in copy["layouts"]] == [
        ("Now", room["layouts"][0]["items"])
    ]
    assert copy["layouts"][0]["id"] != room["layouts"][0]["id"]


def test_openings_are_saved_with_the_room(client):
    room = _room(client, openings=[WINDOW])
    assert room["openings"] == [WINDOW]
    url = f"{URL}/rooms/{room['id']}"
    r = client.patch(url, json={"openings": [DOOR, WINDOW]})
    assert r.status_code == 200, r.text
    assert client.get(url).json()["openings"] == [DOOR, WINDOW]
    # Changing something else leaves them.
    client.patch(url, json={"name": "Office"})
    assert client.get(url).json()["openings"] == [DOOR, WINDOW]
    assert client.patch(url, json={"openings": []}).json()["openings"] == []


def test_an_opening_whose_wall_is_gone_is_kept(client):
    room = _room(client, openings=[WINDOW])
    moved = [{"x": 500, "y": 0, "w": 50, "d": 50}]
    r = client.patch(
        f"{URL}/rooms/{room['id']}", json={"rects": moved, "openings": [WINDOW]}
    )
    assert r.status_code == 200, r.text
    assert r.json()["openings"] == [WINDOW]


@pytest.mark.parametrize(
    "opening",
    [
        {**DOOR, "w": 19},
        {**DOOR, "w": 10_001},
        {**DOOR, "n": 0},
        {**DOOR, "opens": "sideways"},
        {**DOOR, "hinge": "top"},
        {**DOOR, "kind": "hatch"},
        {**WINDOW, "w": 19},
        {**WINDOW, "h": 19},
        {**WINDOW, "sill": -1},
        {**WINDOW, "sill": 131},
        {k: v for k, v in WINDOW.items() if k != "sill"},
    ],
)
def test_opening_validation(client, opening):
    r = client.post(f"{URL}/rooms", json={**ROOM, "openings": [opening]})
    assert r.status_code == 422
    room = _room(client)
    url = f"{URL}/rooms/{room['id']}"
    assert client.patch(url, json={"openings": [opening]}).status_code == 422
    assert client.get(url).json()["openings"] == []


def test_a_window_can_reach_the_ceiling_and_be_20_cm_wide(client):
    window = {**WINDOW, "sill": 130, "w": 20}
    assert _room(client, openings=[window])["openings"] == [window]


def test_the_ceiling_cant_go_under_a_window(client):
    room = _room(client, openings=[WINDOW])
    url = f"{URL}/rooms/{room['id']}"
    r = client.patch(url, json={"height": 209})
    assert r.status_code == 422
    assert r.json()["detail"] == "A window can't go above the ceiling"
    assert client.get(url).json()["height"] == 250
    assert client.patch(url, json={"height": 210}).status_code == 200


def test_at_most_50_openings(client):
    assert len(_room(client, openings=[DOOR] * 50)["openings"]) == 50
    r = client.post(f"{URL}/rooms", json={**ROOM, "openings": [DOOR] * 51})
    assert r.status_code == 422


def test_delete_a_room_deletes_its_layouts(client):
    room = _room(client)
    assert client.delete(f"{URL}/rooms/{room['id']}").status_code == 204
    assert client.get(f"{URL}/rooms/{room['id']}").status_code == 404
    assert client.get(f"{URL}/rooms").json() == []


def test_layouts_add_edit_and_delete(client):
    room = _room(client)
    base = f"{URL}/rooms/{room['id']}/layouts"
    first = room["layouts"][0]["id"]
    r = client.post(base, json={"name": " Idea ", "items": [ITEM]})
    assert r.status_code == 201, r.text
    idea = r.json()
    assert (idea["name"], len(idea["items"])) == ("Idea", 1)

    moved = {**ITEM, "x": 100, "rot": 90}
    r = client.patch(f"{base}/{idea['id']}", json={"items": [moved]})
    assert r.status_code == 200, r.text
    assert (r.json()["name"], r.json()["items"][0]["x"]) == ("Idea", 100)
    r = client.patch(f"{base}/{idea['id']}", json={"name": "Window desk"})
    assert (r.json()["name"], r.json()["items"][0]["rot"]) == ("Window desk", 90)

    assert client.delete(f"{base}/{idea['id']}").status_code == 204
    layouts = client.get(f"{URL}/rooms/{room['id']}").json()["layouts"]
    assert [lay["id"] for lay in layouts] == [first]


def test_the_last_layout_cant_be_deleted(client):
    room = _room(client)
    layout = room["layouts"][0]["id"]
    r = client.delete(f"{URL}/rooms/{room['id']}/layouts/{layout}")
    assert r.status_code == 409
    assert r.json()["detail"] == "A room keeps at least one layout"


def test_a_layout_must_belong_to_the_room_in_the_path(client):
    a, b = _room(client), _room(client)
    layout = b["layouts"][0]["id"]
    r = client.patch(f"{URL}/rooms/{a['id']}/layouts/{layout}", json={"name": "x"})
    assert r.status_code == 404


@pytest.mark.parametrize(
    "changes",
    [
        {"name": "   "},
        {"name": "x" * 101},
        {"height": 49},
        {"height": 1001},
        {"rects": []},
        {"rects": [{"x": 0, "y": 0, "w": 19, "d": 100}]},
        {"rects": [{"x": 0, "y": 0, "w": 100}]},
    ],
)
def test_room_validation(client, changes):
    assert client.post(f"{URL}/rooms", json={**ROOM, **changes}).status_code == 422


@pytest.mark.parametrize(
    "item",
    [
        {**ITEM, "rot": 45},
        {**ITEM, "z": -1},
        {**ITEM, "boxes": []},
        {**ITEM, "boxes": [{**BOX, "w": 0}]},
        {**ITEM, "boxes": [{**BOX, "color": "red"}]},
        {**ITEM, "name": ""},
    ],
)
def test_item_validation(client, item):
    room = _room(client)
    r = client.post(
        f"{URL}/rooms/{room['id']}/layouts", json={"name": "x", "items": [item]}
    )
    assert r.status_code == 422


def test_item_ids_are_unique_in_a_layout(client):
    room = _room(client)
    r = client.post(
        f"{URL}/rooms/{room['id']}/layouts",
        json={"name": "x", "items": [ITEM, {**ITEM, "name": "Twin"}]},
    )
    assert r.status_code == 422
    assert "Each item needs its own id" in r.text


def test_furniture_catalogue(client):
    shelf = {**BOX, "y": 0, "z": 75, "h": 40, "d": 25}
    r = client.post(
        f"{URL}/furniture", json={"name": "desk + hutch", "boxes": [BOX, shelf]}
    )
    assert r.status_code == 201, r.text
    desk = r.json()
    assert (desk["name"], len(desk["boxes"])) == ("desk + hutch", 2)
    client.post(f"{URL}/furniture", json={"name": "Bed", "boxes": [BOX]})
    assert [f["name"] for f in client.get(f"{URL}/furniture").json()] == [
        "Bed",
        "desk + hutch",
    ]

    r = client.patch(f"{URL}/furniture/{desk['id']}", json={"boxes": [BOX]})
    assert r.status_code == 200
    assert (r.json()["name"], len(r.json()["boxes"])) == ("desk + hutch", 1)

    assert client.delete(f"{URL}/furniture/{desk['id']}").status_code == 204
    assert [f["name"] for f in client.get(f"{URL}/furniture").json()] == ["Bed"]
    r = client.post(f"{URL}/furniture", json={"name": "Empty", "boxes": []})
    assert r.status_code == 422


def _import(client, *pieces):
    return client.post(f"{URL}/furniture/import", json={"pieces": pieces})


def test_import_needs_the_tools_app():
    c = _client("carol@example.com", apps=("media",))
    try:
        assert _import(c, {"name": "Desk", "boxes": [BOX]}).status_code == 403
    finally:
        c.__exit__(None, None, None)
    with TestClient(app.app) as anon:
        assert _import(anon, {"name": "Desk", "boxes": [BOX]}).status_code == 401


def test_import_adds_every_piece_even_with_a_name_already_used(client, other):
    client.post(f"{URL}/furniture", json={"name": "Desk", "boxes": [BOX]})
    r = _import(
        client, {"name": "Desk", "boxes": [BOX]}, {"name": "Bed", "boxes": [BOX, BOX]}
    )
    assert r.status_code == 201, r.text
    assert [(f["name"], len(f["boxes"])) for f in r.json()] == [("Desk", 1), ("Bed", 2)]
    names = [f["name"] for f in client.get(f"{URL}/furniture").json()]
    assert names == ["Bed", "Desk", "Desk"]
    assert other.get(f"{URL}/furniture").json() == []


def test_import_adds_nothing_when_a_piece_is_invalid(client):
    r = _import(client, {"name": "Desk", "boxes": [BOX]}, {"name": "Bad", "boxes": []})
    assert r.status_code == 422
    assert _import(client).status_code == 422
    assert client.get(f"{URL}/furniture").json() == []


def test_import_adds_nothing_past_the_limit(client):
    piece = {"name": "Desk", "boxes": [BOX]}
    client.post(f"{URL}/furniture", json=piece)
    r = _import(client, *[piece] * 100)
    assert r.status_code == 409
    assert r.json()["detail"] == "At most 100 pieces of furniture"
    assert len(client.get(f"{URL}/furniture").json()) == 1
    assert _import(client, *[piece] * 99).status_code == 201


def test_other_users_rows_are_404(client, other):
    room = _room(client)
    layout = room["layouts"][0]["id"]
    piece = client.post(
        f"{URL}/furniture", json={"name": "Desk", "boxes": [BOX]}
    ).json()

    assert other.get(f"{URL}/rooms").json() == []
    assert other.get(f"{URL}/furniture").json() == []
    assert other.get(f"{URL}/rooms/{room['id']}").status_code == 404
    assert (
        other.patch(f"{URL}/rooms/{room['id']}", json={"name": "x"}).status_code == 404
    )
    assert other.post(f"{URL}/rooms/{room['id']}/duplicate").status_code == 404
    assert other.delete(f"{URL}/rooms/{room['id']}").status_code == 404
    path = f"{URL}/rooms/{room['id']}/layouts"
    assert other.post(path, json={"name": "x"}).status_code == 404
    assert other.patch(f"{path}/{layout}", json={"name": "x"}).status_code == 404
    assert other.delete(f"{path}/{layout}").status_code == 404
    furniture = f"{URL}/furniture/{piece['id']}"
    assert other.patch(furniture, json={"name": "x"}).status_code == 404
    assert other.delete(furniture).status_code == 404
    # Nothing changed for the owner.
    assert client.get(f"{URL}/rooms/{room['id']}").json()["name"] == "Bedroom"


def test_owner_and_ids_come_from_the_server(client, other):
    r = client.post(f"{URL}/rooms", json={**ROOM, "id": 999, "user_id": 12345})
    assert r.status_code == 201
    assert r.json()["id"] != 999
    assert other.get(f"{URL}/rooms").json() == []


def test_room_limit(client, monkeypatch):
    from domains.tools import rooms

    monkeypatch.setattr(rooms, "MAX_ROOMS", 2)
    room = _room(client)
    _room(client)
    r = client.post(f"{URL}/rooms", json=ROOM)
    assert (r.status_code, r.json()["detail"]) == (409, "At most 2 rooms")
    assert client.post(f"{URL}/rooms/{room['id']}/duplicate").status_code == 409


def test_furniture_limit(client, monkeypatch):
    from domains.tools import rooms

    monkeypatch.setattr(rooms, "MAX_FURNITURE", 1)
    piece = {"name": "Desk", "boxes": [BOX]}
    assert client.post(f"{URL}/furniture", json=piece).status_code == 201
    r = client.post(f"{URL}/furniture", json=piece)
    assert (r.status_code, r.json()["detail"]) == (
        409,
        "At most 1 pieces of furniture",
    )
