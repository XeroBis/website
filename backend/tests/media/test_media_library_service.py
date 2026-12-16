"""`domains.media.library` called directly, without FastAPI (as the MCP tools
will): same answers as the routes, scoped to the user, `NotFoundError` for
anything else."""

import pytest

from core import database
from core.models import User
from domains.media import library
from tests.media.conftest import URL


@pytest.fixture
def db():
    with database.SessionLocal() as session:
        yield session


def _user(db, email: str) -> User:
    return db.query(User).filter(User.email == email).one()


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
        {"sort": "finished"},
    ],
)
def test_list_library_matches_the_route(client, shelf, db, params):
    alice = _user(db, "alice@example.com")
    direct = library.list_library(db, alice, **params)
    routed = client.get(f"{URL}/library", params=params).json()
    assert [e.model_dump(mode="json") for e in direct] == routed


def test_reads_match_the_routes(client, shelf, db):
    alice = _user(db, "alice@example.com")
    entry_id, series_id = shelf["book"]["id"], shelf["series"]["id"]
    pairs = [
        (library.get_entry(db, alice, entry_id), f"/library/{entry_id}"),
        (library.get_series(db, alice, series_id), f"/series/{series_id}"),
    ]
    for direct, path in pairs:
        assert direct.model_dump(mode="json") == client.get(URL + path).json()
    assert [s.model_dump(mode="json") for s in library.list_series(db, alice)] == (
        client.get(f"{URL}/series").json()
    )
    assert library.library_genres(db, alice) == ["Drama", "SF"]
    assert library.library_genres(db, alice, "books") == ["SF"]


def test_another_users_library_is_not_found(shelf, other_client, db):
    bob = _user(db, "bob@example.com")
    assert library.list_library(db, bob) == []
    assert library.list_series(db, bob) == []
    assert library.library_genres(db, bob) == []
    with pytest.raises(library.NotFoundError):
        library.get_entry(db, bob, shelf["book"]["id"])
    with pytest.raises(library.NotFoundError):
        library.get_series(db, bob, shelf["series"]["id"])
    with pytest.raises(library.NotFoundError):
        library.get_entry(db, bob, 999_999)


@pytest.mark.parametrize("path", ["/series", "/series/{id}"])
def test_series_reads_need_the_media_app(anon, media_client, shelf, path):
    url = URL + path.format(id=shelf["series"]["id"])
    assert anon.get(url).status_code == 401
    assert media_client("eve@example.com", apps=()).get(url).status_code == 403
