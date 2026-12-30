"""`/api/media/library/{id}/viewings`: the day of a film, book, episode or
run of chapters."""

from datetime import date, timedelta

import pytest

from tests.media.test_media_status_rules import act, dates, watch

URL = "/api/media/library"


def add(client, entry_id, expect=201, **body):
    r = client.post(f"{URL}/{entry_id}/viewings", json={"viewed_on": None} | body)
    assert r.status_code == expect, r.text
    return r.json()


def remove(client, entry_id, viewing_id):
    r = client.delete(f"{URL}/{entry_id}/viewings/{viewing_id}")
    assert r.status_code == 200, r.text
    return r.json()


# ── films and books ──────────────────────────────────────────────────────────


def test_a_film_lists_every_date_latest_first(client, add_manual):
    entry_id = add_manual(type="film")["id"]
    assert add(client, entry_id, viewed_on="2019-02-03")["status"] == "done"
    add(client, entry_id)
    entry = add(client, entry_id, viewed_on="2026-11-23")
    assert dates(entry) == ["2026-11-23", "2019-02-03", None]
    assert entry["last_viewed_on"] == "2026-11-23"


def test_change_and_remove_a_date(client, add_manual):
    entry_id = add_manual(type="film")["id"]
    [viewing] = add(client, entry_id, viewed_on="2019-02-03")["viewings"]
    url = f"{URL}/{entry_id}/viewings/{viewing['id']}"
    r = client.put(url, json={"viewed_on": "2018-05-05"})
    assert (r.status_code, dates(r.json())) == (200, ["2018-05-05"])
    assert dates(client.put(url, json={"viewed_on": None}).json()) == [None]
    # An unknown date is said, not forgotten.
    assert client.put(url, json={}).status_code == 422
    entry = remove(client, entry_id, viewing["id"])
    assert (entry["viewings"], entry["status"]) == ([], "want")
    assert client.delete(url).status_code == 404


def test_an_earlier_read_does_not_finish_the_book_being_read(client, add_manual):
    entry_id = add_manual(status="in_progress")["id"]
    entry = add(client, entry_id, viewed_on="2019-02-03")
    assert entry["status"] == "in_progress"
    assert remove(client, entry_id, entry["viewings"][0]["id"])["status"] == (
        "in_progress"
    )


def test_no_date_after_tomorrow(client, add_manual):
    """Tomorrow passes: the server's date can be a day behind the reader's."""
    entry_id = add_manual()["id"]
    day = date.today()
    body = {"viewed_on": (day + timedelta(days=2)).isoformat()}
    assert "can't be in the future" in str(add(client, entry_id, 422, **body))
    tomorrow = (day + timedelta(days=1)).isoformat()
    assert add(client, entry_id, viewed_on=tomorrow)["last_viewed_on"] == tomorrow


@pytest.mark.parametrize(
    "media_type, body, message",
    [
        ("film", {"chapter": 1}, "The chapter is for webtoons only"),
        (
            "book",
            {"episodes": [{"season": 1, "episode": 1}]},
            "Episodes are for series only",
        ),
        ("series", {}, "Say which episodes were watched"),
        ("webtoon", {}, "Say up to which chapter was read"),
    ],
)
def test_the_body_must_fit_the_type(client, add_manual, media_type, body, message):
    entry_id = add_manual(type=media_type)["id"]
    assert add(client, entry_id, 422, **body)["detail"] == message


# ── episodes ─────────────────────────────────────────────────────────────────


def test_each_episode_has_its_date_and_the_status_follows(client, add_series):
    entry_id = add_series([2])["id"]
    first = watch(client, entry_id, (1, 1), viewed_on="2026-01-05")
    assert first["status"] == "in_progress"
    both = watch(client, entry_id, (1, 2), viewed_on="2026-01-12")
    assert (both["status"], both["last_viewed_on"]) == ("done", "2026-01-12")
    assert [(v["episode"], v["viewed_on"]) for v in both["viewings"]] == [
        (2, "2026-01-12"),
        (1, "2026-01-05"),
    ]
    back = remove(client, entry_id, both["viewings"][0]["id"])
    assert (back["status"], back["current_episode"]) == ("in_progress", 1)
    assert remove(client, entry_id, back["viewings"][0]["id"])["status"] == "want"


def test_with_earlier_fills_the_gap_without_touching_what_was_seen(client, add_series):
    entry_id = add_series([3, 3])["id"]
    watch(client, entry_id, (1, 2), viewed_on="2026-01-05")
    entry = add(
        client,
        entry_id,
        viewed_on="2026-02-01",
        episodes=[{"season": 2, "episode": 2}],
        with_earlier=True,
    )
    seen = {(v["season"], v["episode"]): v["viewed_on"] for v in entry["viewings"]}
    assert seen == {
        (1, 1): "2026-02-01",
        (1, 2): "2026-01-05",
        (1, 3): "2026-02-01",
        (2, 1): "2026-02-01",
        (2, 2): "2026-02-01",
    }
    assert len(entry["viewings"]) == 5


def test_with_earlier_and_unknown_counts_fills_the_season(client, add_manual):
    entry_id = add_manual(type="series")["id"]
    episodes = [{"season": 2, "episode": 3}]
    entry = add(client, entry_id, episodes=episodes, with_earlier=True)
    assert {(v["season"], v["episode"]) for v in entry["viewings"]} == {
        (2, 1),
        (2, 2),
        (2, 3),
    }


def test_an_episode_past_the_seasons_known_count_is_422(client, add_series):
    entry_id = add_series([10, 10])["id"]
    r = add(client, entry_id, 422, episodes=[{"season": 2, "episode": 11}])
    assert r["detail"] == "Season 2 has 10 episodes"
    assert client.get(f"{URL}/{entry_id}").json()["viewings"] == []


def test_a_dropped_series_stays_dropped_when_an_episode_is_removed(client, add_series):
    entry_id = add_series([3])["id"]
    entry = watch(client, entry_id, (1, 1), (1, 2))
    act(client, entry_id, "drop")
    assert remove(client, entry_id, entry["viewings"][0]["id"])["status"] == "dropped"


def test_removing_an_old_watch_leaves_the_current_one_alone(client, add_series):
    entry_id = add_series([1])["id"]
    old = watch(client, entry_id, (1, 1))["viewings"][0]
    act(client, entry_id, "start")
    entry = remove(client, entry_id, old["id"])
    assert (entry["status"], entry["run"]) == ("in_progress", 2)


# ── chapters ─────────────────────────────────────────────────────────────────


def test_chapters_make_one_row_per_day(client, add_manual):
    entry_id = add_manual(type="webtoon")["id"]
    add(client, entry_id, chapter=60)
    add(client, entry_id, chapter=70, viewed_on="2026-12-06")
    entry = add(client, entry_id, chapter=74, viewed_on="2026-12-06")
    assert [(v["chapter"], v["viewed_on"]) for v in entry["viewings"]] == [
        (74, "2026-12-06"),
        (60, None),
    ]
    assert (entry["current_chapter"], entry["status"]) == (74, "in_progress")
    r = add(client, entry_id, 409, chapter=74)
    assert r["detail"] == "You already read up to chapter 74"
    # Without its last day, the reader is back where the one before ended.
    back = remove(client, entry_id, entry["viewings"][0]["id"])
    assert back["current_chapter"] == 60


@pytest.mark.parametrize("chapter", [0, 10000])
def test_chapter_bounds(client, add_manual, chapter):
    entry_id = add_manual(type="webtoon")["id"]
    add(client, entry_id, 422, chapter=chapter)
