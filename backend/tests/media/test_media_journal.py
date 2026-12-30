"""`GET /api/media/journal`: what was read or watched, by month or year."""

from datetime import date

URL = "/api/media/journal"


def _view(client, entry_id, viewed_on, **body):
    r = client.post(
        f"/api/media/library/{entry_id}/viewings", json={"viewed_on": viewed_on} | body
    )
    assert r.status_code == 201, r.text


def _episodes(*episodes):
    return [{"season": s, "episode": e} for s, e in episodes]


def _get(client, **params):
    r = client.get(URL, params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _lines(client, **params):
    return [(e["date"], e["entry"]["item"]["title"]) for e in _get(client, **params)]


def test_month_year_and_type(client, add_manual):
    book = add_manual(title="Book")["id"]
    film = add_manual(type="film", title="Film")["id"]
    _view(client, book, "2026-11-03")
    _view(client, film, "2026-11-03")
    _view(client, film, "2026-10-28")
    _view(client, book, "2025-11-02")
    _view(client, book, None)

    november = [("2026-11-03", "Film"), ("2026-11-03", "Book")]
    assert _lines(client, year=2026, month=11) == november
    assert _lines(client, year=2026) == [*november, ("2026-10-28", "Film")]
    assert _lines(client, year=2025, month=11) == [("2025-11-02", "Book")]
    assert _lines(client, year=2024) == []
    assert _lines(client, year=2026, type="book") == [("2026-11-03", "Book")]
    assert all(e["finished"] for e in _get(client, year=2026))


def test_a_days_episodes_share_a_line(client, add_series):
    show = add_series([3])["id"]
    _view(client, show, "2026-11-02", episodes=_episodes((1, 2), (1, 1)))
    _view(client, show, "2026-11-09", episodes=_episodes((1, 3)))
    last, first = _get(client, year=2026, month=11)
    assert (first["episodes"], first["finished"]) == (_episodes((1, 1), (1, 2)), False)
    assert (last["episodes"], last["finished"]) == (_episodes((1, 3)), True)
    # Watching it again doesn't take the first finish away.
    client.post(f"/api/media/library/{show}/start")
    assert [e["finished"] for e in _get(client, year=2026)] == [True, False]


def test_chapters_follow_the_day_before(client, add_manual):
    webtoon = add_manual(type="webtoon", title="Tower")["id"]
    _view(client, webtoon, None, chapter=60)
    _view(client, webtoon, "2026-12-06", chapter=74)
    _view(client, webtoon, "2026-12-13", chapter=75)
    lines = _get(client, year=2026, month=12)
    assert [e["chapters"] for e in lines] == [
        {"first": 75, "last": 75},
        {"first": 61, "last": 74},
    ]
    assert [e["finished"] for e in lines] == [False, False]


def test_validation_and_isolation(client, other_client, add_manual):
    entry = add_manual()["id"]
    client.post(f"/api/media/library/{entry}/finish")
    today = date.today()
    assert len(_lines(client, year=today.year, month=today.month)) == 1
    assert _lines(other_client, year=today.year, month=today.month) == []
    for params in ({}, {"year": 2026, "month": 13}):
        assert client.get(URL, params=params).status_code == 422
