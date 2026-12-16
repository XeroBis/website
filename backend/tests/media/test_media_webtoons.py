"""Webtoons: AniList search and add, chapter progress, the webtoons shelf."""

import json
from datetime import date

from tests.media.conftest import URL, FakeWeb

ANILIST = "graphql.anilist.co/"
COVERS = "s4.anilist.co/file/anilistcdn/media/manga/cover"


def anilist_media(media_id: int, title="Tower of God", **fields) -> dict:
    return {
        "id": media_id,
        "title": {"english": title, "romaji": "Kami no Tou", "native": "신의 탑"},
        "startDate": {"year": 2010},
        "countryOfOrigin": "KR",
        "chapters": None,
        "genres": ["Action", "Fantasy"],
        "description": "A boy <i>climbs</i> a tower.<br><br>Then more.",
        "coverImage": {
            "extraLarge": f"https://{COVERS}/large/{media_id}.jpg",
            "medium": f"https://{COVERS}/small/{media_id}.jpg",
        },
        "staff": {
            "edges": [
                {"role": "Story & Art", "node": {"name": {"full": "SIU"}}},
                {"role": "Translator (English)", "node": {"name": {"full": "X"}}},
            ]
        },
        **fields,
    }


def anilist_details(web: FakeWeb, media_id: int, **fields) -> None:
    web.json(ANILIST, {"data": {"Media": anilist_media(media_id, **fields)}})
    web.image(f"{COVERS}/large/{media_id}.jpg")


def add_webtoon(client, web, media_id=85143, **fields) -> dict:
    anilist_details(web, media_id, **fields)
    r = client.post(
        f"{URL}/library/from-search",
        json={"source": "anilist", "external_id": str(media_id), "type": "webtoon"},
    )
    assert r.status_code == 201, r.text
    return r.json()


def act(client, entry_id: int, action: str, expect: int = 200) -> dict:
    r = client.post(f"{URL}/library/{entry_id}/{action}")
    assert r.status_code == expect, r.text
    return r.json()


def test_search_leaves_japanese_manga_out(client, web):
    web.json(
        ANILIST,
        {
            "data": {
                "Page": {
                    "media": [
                        anilist_media(1),
                        anilist_media(2, title="One Piece", countryOfOrigin="JP"),
                        anilist_media(3, title="Lore Olympus", countryOfOrigin="US"),
                    ]
                }
            }
        },
    )
    r = client.get(f"{URL}/search", params={"type": "webtoon", "q": "tower"})
    assert r.status_code == 200, r.text
    hits = r.json()
    assert [(h["external_id"], h["title"]) for h in hits] == [
        ("1", "Tower of God"),
        ("3", "Lore Olympus"),
    ]
    assert hits[0]["source"] == "anilist"
    assert hits[0]["creators"] == "SIU"
    assert hits[0]["thumb_url"] == f"https://{COVERS}/small/1.jpg"
    sent = json.loads(web.requests[0].content)
    assert sent["variables"]["search"] == "tower"


def test_search_marks_webtoons_already_in_the_library(client, web):
    entry = add_webtoon(client, web, 1)
    web.json(ANILIST, {"data": {"Page": {"media": [anilist_media(1)]}}})
    hits = client.get(f"{URL}/search", params={"type": "webtoon", "q": "t"}).json()
    assert hits[0]["library_entry_id"] == entry["id"]


def test_webtoon_search_has_no_pages(client):
    r = client.get(f"{URL}/search", params={"type": "webtoon", "q": "t", "page": 2})
    assert r.status_code == 422


def test_add_from_anilist_fills_metadata_and_cover(client, web):
    entry = add_webtoon(client, web, chapters=588)
    item = entry["item"]
    assert (item["type"], item["source"], item["external_id"]) == (
        "webtoon",
        "anilist",
        "85143",
    )
    assert (item["title"], item["title_fr"], item["original_title"]) == (
        "Tower of God",
        None,
        "신의 탑",
    )
    assert item["creators"] == "SIU"
    assert item["year"] == 2010
    assert item["genres"] == ["Action", "Fantasy"]
    assert item["synopsis"] == "A boy climbs a tower.\nThen more."
    assert item["chapter_count"] == 588
    assert item["has_cover"] is True
    assert entry["current_chapter"] is None
    assert entry["progress"] == {"watched": 0, "total": 588}


def test_romaji_title_when_no_english_one(client, web):
    media = anilist_media(85143)
    media["title"] = {"english": None, "romaji": "Na Honjaman", "native": "나"}
    web.json(ANILIST, {"data": {"Media": media}})
    web.image(f"{COVERS}/large/85143.jpg")
    r = client.post(
        f"{URL}/library/from-search",
        json={"source": "anilist", "external_id": "85143", "type": "webtoon"},
    )
    assert r.json()["item"]["title"] == "Na Honjaman"


def test_adding_the_same_anilist_item_twice_reuses_the_catalog_row(
    client, other_client, web
):
    first = add_webtoon(client, web)
    r = other_client.post(
        f"{URL}/library/from-search",
        json={"source": "anilist", "external_id": "85143", "type": "webtoon"},
    )
    assert r.status_code == 201
    assert r.json()["item"]["id"] == first["item"]["id"]
    assert len(web.requests) == 2  # details + cover, once


def test_source_must_match_the_type(client):
    for body in (
        {"source": "anilist", "external_id": "1", "type": "book"},
        {"source": "tmdb", "external_id": "1", "type": "webtoon"},
    ):
        r = client.post(f"{URL}/library/from-search", json=body)
        assert r.status_code == 422, body


def test_not_an_anilist_id_is_502(client):
    r = client.post(
        f"{URL}/library/from-search",
        json={"source": "anilist", "external_id": "abc", "type": "webtoon"},
    )
    assert r.status_code == 502


def test_start_sets_chapter_zero_and_next_chapter_counts_up(client, web):
    entry = add_webtoon(client, web, chapters=2)
    entry = act(client, entry["id"], "start")
    assert (entry["current_chapter"], entry["progress"]) == (
        0,
        {"watched": 0, "total": 2},
    )
    entry = act(client, entry["id"], "next-chapter")
    assert entry["current_chapter"] == 1
    act(client, entry["id"], "next-chapter")
    # Past the known total: never refused, progress stays at the total.
    entry = act(client, entry["id"], "next-chapter")
    assert entry["current_chapter"] == 3
    assert entry["progress"] == {"watched": 2, "total": 2}
    assert entry["status"] == "in_progress"


def test_reading_again_restarts_at_chapter_zero(client, web):
    entry_id = add_webtoon(client, web)["id"]
    act(client, entry_id, "start")
    act(client, entry_id, "next-chapter")
    act(client, entry_id, "finish")
    assert act(client, entry_id, "start")["current_chapter"] == 0


def test_ongoing_webtoon_has_no_progress(client, web):
    entry_id = add_webtoon(client, web)["id"]
    entry = act(client, entry_id, "start")
    assert entry["progress"] is None


def test_next_chapter_refusals(client, web, add_manual):
    webtoon = add_webtoon(client, web)
    r = client.post(f"{URL}/library/{webtoon['id']}/next-chapter")
    assert (r.status_code, r.json()["detail"]) == (409, "Start the webtoon first")
    book = add_manual()
    act(client, book["id"], "start")
    r = client.post(f"{URL}/library/{book['id']}/next-chapter")
    assert (r.status_code, r.json()["detail"]) == (
        409,
        "+1 chapter is only for webtoons",
    )


def test_next_chapter_on_another_users_entry_is_404(client, other_client, web):
    entry_id = add_webtoon(client, web)["id"]
    assert other_client.post(f"{URL}/library/{entry_id}/next-chapter").status_code == (
        404
    )


def test_chapter_set_by_hand(client, web, add_manual):
    entry_id = add_webtoon(client, web)["id"]
    r = client.patch(f"{URL}/library/{entry_id}", json={"current_chapter": 42})
    assert (r.status_code, r.json()["current_chapter"]) == (200, 42)
    r = client.patch(f"{URL}/library/{entry_id}", json={"current_chapter": 10000})
    assert r.status_code == 422
    book_id = add_manual()["id"]
    r = client.patch(f"{URL}/library/{book_id}", json={"current_chapter": 1})
    assert (r.status_code, r.json()["detail"]) == (
        422,
        "The chapter is for webtoons only",
    )


def test_webtoons_cannot_be_owned(client, add_manual):
    r = client.post(
        f"{URL}/library/manual",
        json={"type": "webtoon", "title": "Mine", "owned": True},
    )
    assert r.status_code == 422
    entry_id = add_manual(type="webtoon")["id"]
    r = client.patch(f"{URL}/library/{entry_id}", json={"owned": True})
    assert (r.status_code, r.json()["detail"]) == (422, "Only books can be owned")


def test_webtoons_shelf(client, web, add_manual):
    add_manual(type="book", title="A book", genres=["Novel"])
    add_manual(type="film", title="A film")
    add_manual(type="webtoon", title="A webtoon", genres=["Romance"])

    def titles(shelf: str) -> list[str]:
        r = client.get(f"{URL}/library", params={"shelf": shelf})
        return [e["item"]["title"] for e in r.json()]

    assert titles("webtoons") == ["A webtoon"]
    assert titles("books") == ["A book"]
    assert titles("videos") == ["A film"]
    genres = client.get(f"{URL}/library/genres", params={"shelf": "webtoons"})
    assert genres.json() == ["Romance"]


def test_journal_filters_webtoons(client, add_manual):
    add_manual(type="webtoon", title="Read", status="done")
    add_manual(type="book", title="Book", status="done")
    today = date.today()
    r = client.get(
        f"{URL}/journal",
        params={"year": today.year, "month": today.month, "type": "webtoon"},
    )
    assert [e["entry"]["item"]["title"] for e in r.json()] == ["Read"]
