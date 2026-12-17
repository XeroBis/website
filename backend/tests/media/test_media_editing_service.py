"""`domains.media.editing` called directly, without FastAPI (as the MCP write
tools will): each refusal is a domain error carrying the route's message, and
nothing is changed."""

from datetime import date

import pytest

from core import database
from core.models import User
from domains.media import editing, library, rules, schemas
from tests.media.conftest import URL


@pytest.fixture
def db():
    with database.SessionLocal() as session:
        yield session


def _user(db, email: str) -> User:
    return db.query(User).filter(User.email == email).one()


def test_edits_apply_like_the_routes(client, add_manual, db):
    alice = _user(db, "alice@example.com")
    webtoon = add_manual(type="webtoon", title="Omniscient Reader")

    started = editing.start(db, alice, webtoon["id"])
    assert started.status == "in_progress" and started.current_chapter == 0
    assert editing.next_chapter(db, alice, webtoon["id"]).current_chapter == 1
    updated = editing.update_entry(
        db, alice, webtoon["id"], schemas.EntryUpdate(rating=8, notes="  ")
    )
    assert updated.rating == 8 and updated.notes is None
    routed = client.get(f"{URL}/library/{webtoon['id']}").json()
    assert updated.model_dump(mode="json") == routed


def test_another_users_entry_or_series_is_not_found(other_client, client, db):
    series = other_client.post(f"{URL}/series", json={"name": "Bob's"}).json()
    entry = other_client.post(
        f"{URL}/library/manual", json={"type": "book", "title": "Bob's book"}
    ).json()
    alice = _user(db, "alice@example.com")

    with pytest.raises(library.NotFoundError):
        editing.start(db, alice, entry["id"])
    with pytest.raises(library.NotFoundError):
        editing.rename_series(db, alice, series["id"], schemas.SeriesIn(name="Mine"))
    assert other_client.get(f"{URL}/library/{entry['id']}").json()["status"] == "want"


def test_refusals_are_domain_errors(client, add_manual, db):
    alice = _user(db, "alice@example.com")
    film = add_manual(type="film", title="Arrival", status="in_progress")
    client.post(f"{URL}/series", json={"name": "Dune"})

    with pytest.raises(editing.InvalidError, match="webtoons only"):
        editing.update_entry(
            db, alice, film["id"], schemas.EntryUpdate(current_chapter=3)
        )
    with pytest.raises(editing.InvalidError, match=schemas.OWNED_BOOKS_ONLY):
        editing.update_entry(db, alice, film["id"], schemas.EntryUpdate(owned=True))
    with pytest.raises(rules.RuleError, match="Already in progress"):
        editing.start(db, alice, film["id"])
    with pytest.raises(editing.ConflictError, match="open session"):
        editing.add_session(
            db, alice, film["id"], schemas.SessionIn(started_on=date(2026, 1, 1))
        )
    with pytest.raises(editing.ConflictError, match="series with that name"):
        editing.create_series(db, alice, schemas.SeriesIn(name="Dune"))
    with pytest.raises(editing.InvalidError, match="ISBN"):
        editing.search(db, alice, type="film", isbn="9780000000000")

    unchanged = client.get(f"{URL}/library/{film['id']}").json()
    assert unchanged["owned"] is False and len(unchanged["sessions"]) == 1
