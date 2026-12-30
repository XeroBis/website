"""Status actions: start, finish, drop, +1 episode (data-model.md `media` rules)."""

from datetime import date

import pytest

TODAY = date.today().isoformat()


def act(client, entry_id, action, expect=200):
    r = client.post(f"/api/media/library/{entry_id}/{action}")
    assert r.status_code == expect, r.text
    return r.json()


def watch(client, entry_id, *episodes, viewed_on=None):
    r = client.post(
        f"/api/media/library/{entry_id}/viewings",
        json={
            "viewed_on": viewed_on,
            "episodes": [{"season": s, "episode": e} for s, e in episodes],
        },
    )
    assert r.status_code == 201, r.text
    return r.json()


def dates(entry):
    return [v["viewed_on"] for v in entry["viewings"]]


def test_new_entry_is_want_without_viewings(add_manual):
    entry = add_manual()
    assert (entry["status"], entry["viewings"], entry["run"]) == ("want", [], 1)
    assert entry["owned"] is False


def test_start_records_no_date(client, add_manual):
    entry = act(client, add_manual()["id"], "start")
    assert (entry["status"], entry["viewings"]) == ("in_progress", [])


@pytest.mark.parametrize("started", [True, False])
@pytest.mark.parametrize("media_type", ["book", "film"])
def test_finish_records_today(client, add_manual, started, media_type):
    entry_id = add_manual(type=media_type)["id"]
    if started:
        act(client, entry_id, "start")
    entry = act(client, entry_id, "finish")
    assert (entry["status"], dates(entry)) == ("done", [TODAY])
    assert entry["last_viewed_on"] == TODAY


def test_finish_on_an_unknown_date(client, add_manual):
    entry = act(client, add_manual()["id"], "finish?undated=true")
    assert (entry["status"], dates(entry)) == ("done", [None])
    assert entry["last_viewed_on"] is None


def test_add_as_read_undated(client, add_manual):
    assert dates(add_manual(status="done", undated=True)) == [None]
    r = client.post(
        "/api/media/library/manual",
        json={"type": "book", "title": "X", "status": "want", "undated": True},
    )
    assert r.status_code == 422


def test_initial_status_goes_through_the_rules(add_manual, add_series):
    started = add_manual(status="in_progress")
    assert (started["status"], started["viewings"]) == ("in_progress", [])
    assert dates(add_manual(title="Read already", status="done")) == [TODAY]
    series = add_series([4], status="in_progress")
    assert (series["current_season"], series["current_episode"]) == (1, 0)
    seen = add_series([2, 1], tmdb_id=101, status="done", undated=True)
    assert seen["progress"] == {"watched": 3, "total": 3}
    assert dates(seen) == [None, None, None]


def test_reread_book_keeps_both_dates(client, add_manual):
    entry_id = add_manual()["id"]
    for _ in range(2):
        act(client, entry_id, "start")
        entry = act(client, entry_id, "finish")
    assert (dates(entry), entry["run"]) == ([TODAY, TODAY], 1)


def test_invalid_transitions_are_409(client, add_manual):
    entry_id = add_manual()["id"]
    act(client, entry_id, "start")
    act(client, entry_id, "start", expect=409)
    act(client, entry_id, "finish")
    act(client, entry_id, "finish", expect=409)
    act(client, entry_id, "drop", expect=409)


def test_dropped_series_resumes_where_it_was(client, add_series):
    entry_id = add_series([3, 3])["id"]
    act(client, entry_id, "start")
    act(client, entry_id, "next-episode")
    act(client, entry_id, "next-episode")
    assert act(client, entry_id, "drop")["status"] == "dropped"
    resumed = act(client, entry_id, "start")
    assert (resumed["status"], resumed["run"]) == ("in_progress", 1)
    assert (resumed["current_season"], resumed["current_episode"]) == (1, 2)


def test_finishing_a_series_marks_only_what_was_left(client, add_series):
    entry_id = add_series([2, 2])["id"]
    watch(client, entry_id, (1, 1), viewed_on="2026-01-05")
    entry = act(client, entry_id, "finish")
    assert entry["status"] == "done"
    assert entry["progress"] == {"watched": 4, "total": 4}
    assert sorted(dates(entry)) == ["2026-01-05", TODAY, TODAY, TODAY]


def test_finishing_a_series_without_counts_records_one_date(client, add_manual):
    whole = act(client, add_manual(type="series")["id"], "finish")
    [viewing] = whole["viewings"]
    assert (viewing["viewed_on"], viewing["season"]) == (TODAY, None)
    # Once some episodes are known, they hold the dates.
    entry_id = add_manual(type="series", title="Other")["id"]
    watch(client, entry_id, (1, 1), viewed_on="2026-01-05")
    entry = act(client, entry_id, "finish")
    assert (entry["status"], dates(entry)) == ("done", ["2026-01-05"])


# ── watching again ───────────────────────────────────────────────────────────


def test_watching_a_series_again_restarts_progress_and_keeps_dates(client, add_series):
    entry_id = add_series([2])["id"]
    watch(client, entry_id, (1, 1), (1, 2), viewed_on="2025-02-03")
    again = act(client, entry_id, "start")
    assert (again["status"], again["run"]) == ("in_progress", 2)
    assert (again["current_season"], again["current_episode"]) == (1, 0)
    assert again["progress"] == {"watched": 0, "total": 2}
    entry = act(client, entry_id, "next-episode")
    assert [(v["run"], v["viewed_on"]) for v in entry["viewings"]] == [
        (2, TODAY),
        (1, "2025-02-03"),
        (1, "2025-02-03"),
    ]


def test_giving_up_a_rewatch_before_any_episode_goes_back_to_done(client, add_series):
    entry_id = add_series([1])["id"]
    act(client, entry_id, "finish")
    act(client, entry_id, "start")
    entry = act(client, entry_id, "drop")
    assert (entry["status"], entry["run"]) == ("done", 1)
    assert entry["progress"] == {"watched": 1, "total": 1}


# ── +1 episode ───────────────────────────────────────────────────────────────


def test_next_episode_rolls_over_seasons_and_finishes_on_the_last(client, add_series):
    entry = add_series([2, 3])
    # Specials and the announced empty season are ignored.
    assert entry["item"]["season_episode_counts"] == [2, 3]
    act(client, entry["id"], "start")
    seen = []
    for _ in range(5):
        e = act(client, entry["id"], "next-episode")
        seen.append((e["current_season"], e["current_episode"], e["status"]))
    assert seen == [
        (1, 1, "in_progress"),
        (1, 2, "in_progress"),
        (2, 1, "in_progress"),
        (2, 2, "in_progress"),
        (2, 3, "done"),
    ]
    assert (e["next_episode"], e["progress"]) == (None, {"watched": 5, "total": 5})
    assert set(dates(e)) == {TODAY}


def test_next_episode_is_the_first_one_missed(client, add_series):
    entry_id = add_series([4])["id"]
    entry = watch(client, entry_id, (1, 1), (1, 3))
    assert entry["next_episode"] == {"season": 1, "episode": 2}
    assert entry["progress"] == {"watched": 2, "total": 4}


def test_next_episode_with_unknown_counts_just_increments(client, add_manual):
    entry_id = add_manual(type="series", title="Homemade")["id"]
    act(client, entry_id, "start")
    for _ in range(3):
        e = act(client, entry_id, "next-episode")
    assert (e["current_season"], e["current_episode"]) == (1, 3)
    assert (e["progress"], e["status"]) == (None, "in_progress")
    watch(client, entry_id, (2, 1))
    e = act(client, entry_id, "next-episode")
    assert (e["current_season"], e["current_episode"]) == (2, 2)


def test_a_season_past_the_known_ones_keeps_the_series_going(client, add_series):
    entry_id = add_series([2])["id"]
    assert act(client, entry_id, "finish")["status"] == "done"
    e = watch(client, entry_id, (2, 1))
    assert (e["status"], e["next_episode"]) == (
        "in_progress",
        {"season": 2, "episode": 2},
    )
    assert act(client, entry_id, "finish")["status"] == "done"


def test_next_episode_needs_an_in_progress_series(client, add_manual, add_series):
    film_id = add_manual(type="film")["id"]
    act(client, film_id, "start")
    act(client, film_id, "next-episode", expect=409)
    act(client, add_series([3])["id"], "next-episode", expect=409)
