"""Paint mixer: default paints, paint edits, recipes and scoping."""

import pytest
from fastapi.testclient import TestClient

import app
from core.security import CSRF_COOKIE
from tests.conftest import login, make_user

URL = "/api/tools"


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


RECIPE = {
    "name": " Sage ",
    "target": "#8A9A5B",
    "result": "#879b5e",
    "distance": 1.8,
    "drops": [
        {"name": "Yellow", "color": "#f5c400", "drops": 3},
        {"name": "Blue", "color": "#1b3a8c", "drops": 1},
    ],
}


def test_needs_the_tools_app():
    c = _client("carol@example.com", apps=("media",))
    try:
        assert c.get(f"{URL}/paints").status_code == 403
    finally:
        c.__exit__(None, None, None)
    with TestClient(app.app) as anon:
        assert anon.get(f"{URL}/recipes").status_code == 401


def test_first_visit_gets_the_default_paints(client):
    paints = client.get(f"{URL}/paints").json()
    assert [(p["name"], p["color"], p["in_search"]) for p in paints] == [
        ("Blue", "#1b3a8c", True),
        ("Red", "#c62828", True),
        ("Yellow", "#f5c400", True),
        ("White", "#ffffff", True),
        ("Black", "#1a1a1a", True),
    ]
    # Listed again: the same rows, not new ones.
    assert client.get(f"{URL}/paints").json() == paints
    # Deleting every paint brings the defaults back.
    for p in paints:
        assert client.delete(f"{URL}/paints/{p['id']}").status_code == 204
    assert len(client.get(f"{URL}/paints").json()) == 5


def test_add_edit_and_delete_paints(client):
    client.get(f"{URL}/paints")
    r = client.post(f"{URL}/paints", json={"name": " Green ", "color": "#2E8B57"})
    assert r.status_code == 201, r.text
    green = r.json()
    assert (green["name"], green["color"], green["in_search"]) == (
        "Green",
        "#2e8b57",
        True,
    )
    assert client.get(f"{URL}/paints").json()[-1]["id"] == green["id"]

    r = client.patch(f"{URL}/paints/{green['id']}", json={"in_search": False})
    assert (r.json()["name"], r.json()["in_search"]) == ("Green", False)
    r = client.patch(f"{URL}/paints/{green['id']}", json={"color": "#00FF00"})
    assert r.json()["color"] == "#00ff00"

    # Names are unique per user regardless of case.
    assert (
        client.post(f"{URL}/paints", json={"name": "blue", "color": "#000000"})
    ).status_code == 409
    assert (
        client.patch(f"{URL}/paints/{green['id']}", json={"name": "RED"})
    ).status_code == 409
    for bad in (
        {"name": "", "color": "#000000"},
        {"name": "x" * 41, "color": "#000000"},
        {"name": "Ok", "color": "red"},
        {"name": "Ok", "color": "#12345"},
    ):
        assert client.post(f"{URL}/paints", json=bad).status_code == 422, bad
    assert (
        client.patch(f"{URL}/paints/{green['id']}", json={"name": None})
    ).status_code == 422

    assert client.delete(f"{URL}/paints/{green['id']}").status_code == 204
    assert len(client.get(f"{URL}/paints").json()) == 5


def test_at_most_twelve_paints(client):
    client.get(f"{URL}/paints")
    for i in range(7):
        r = client.post(f"{URL}/paints", json={"name": f"P{i}", "color": "#808080"})
        assert r.status_code == 201
    r = client.post(f"{URL}/paints", json={"name": "Too many", "color": "#808080"})
    assert r.status_code == 409


def test_recipes(client):
    r = client.post(f"{URL}/recipes", json=RECIPE)
    assert r.status_code == 201, r.text
    first = r.json()
    assert (first["name"], first["target"], first["drops"]) == (
        "Sage",
        "#8a9a5b",
        RECIPE["drops"],
    )
    second = client.post(f"{URL}/recipes", json=RECIPE | {"name": "Again"}).json()
    assert [x["id"] for x in client.get(f"{URL}/recipes").json()] == [
        second["id"],
        first["id"],
    ]
    assert client.delete(f"{URL}/recipes/{first['id']}").status_code == 204
    assert [x["id"] for x in client.get(f"{URL}/recipes").json()] == [second["id"]]


@pytest.mark.parametrize(
    "change",
    [
        {"name": " "},
        {"distance": -1},
        {"target": "#zzzzzz"},
        {"drops": []},
        {"drops": [{"name": "Yellow", "color": "#f5c400", "drops": 6}]},
        {"drops": [{"name": "Yellow", "color": "#f5c400", "drops": 0}]},
        {
            "drops": [
                {"name": "Yellow", "color": "#f5c400", "drops": 1},
                {"name": "yellow", "color": "#f5c400", "drops": 2},
            ]
        },
        {
            "drops": [
                {"name": f"P{i}", "color": "#000000", "drops": 1} for i in range(7)
            ]
        },
    ],
)
def test_invalid_recipes(client, change):
    assert client.post(f"{URL}/recipes", json=RECIPE | change).status_code == 422


def test_rows_are_per_user(client, other):
    paint = client.get(f"{URL}/paints").json()[0]
    recipe = client.post(f"{URL}/recipes", json=RECIPE).json()
    assert other.get(f"{URL}/recipes").json() == []
    assert (
        other.patch(f"{URL}/paints/{paint['id']}", json={"name": "Mine"}).status_code
        == 404
    )
    assert other.delete(f"{URL}/paints/{paint['id']}").status_code == 404
    assert other.delete(f"{URL}/recipes/{recipe['id']}").status_code == 404
    # Each user has their own defaults, with the same names.
    assert [p["name"] for p in other.get(f"{URL}/paints").json()][0] == "Blue"
