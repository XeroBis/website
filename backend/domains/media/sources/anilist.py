"""AniList client (webtoons). Public GraphQL API, no key.

AniList files webtoons as `MANGA` (comics) in any format but `NOVEL`; what
sets them apart is mostly where they come from, so Japanese titles are left
out of the search (Korean manhwa, Chinese manhua, Western webtoons stay).
Titles are English, or romaji when there's no English one; AniList has no
French titles. The chapter total is only known once a webtoon is finished.
"""

import re

import httpx2

from domains.media.models import MediaSource, MediaType
from domains.media.sources import http
from domains.media.sources.http import NotAtSourceError, SourceError
from domains.media.sources.text import plain_text
from domains.media.sources.types import Details, SearchHit

API = "https://graphql.anilist.co"
SEARCH_LIMIT = 10
# Fetched before Japanese titles are dropped, so 10 usually remain.
SEARCH_FETCH = 30
MEDIA_ID = re.compile(r"^\d{1,10}$")
# Staff roles that make a webtoon's creators (others: translators, letterers…).
CREATOR_ROLES = {"story & art", "story", "art", "original story"}

_FIELDS = """
  id
  title { english romaji native }
  startDate { year }
  countryOfOrigin
  chapters
  genres
  description(asHtml: false)
  coverImage { extraLarge large medium }
  staff(sort: RELEVANCE, perPage: 10) { edges { role node { name { full } } } }
"""

SEARCH_QUERY = f"""
query ($search: String, $perPage: Int) {{
  Page(perPage: $perPage) {{
    media(search: $search, type: MANGA, format_not_in: [NOVEL],
          isAdult: false, sort: SEARCH_MATCH) {{ {_FIELDS} }}
  }}
}}
"""

DETAILS_QUERY = f"""
query ($id: Int) {{
  Media(id: $id, type: MANGA) {{ {_FIELDS} }}
}}
"""


def _post(query: str, variables: dict) -> dict:
    try:
        with http.client() as c:
            r = c.post(API, json={"query": query, "variables": variables})
            r.raise_for_status()
    except httpx2.HTTPError as exc:
        raise http.failure("AniList", exc) from exc
    return r.json().get("data") or {}


def _title(media: dict) -> str:
    titles = media.get("title") or {}
    return titles.get("english") or titles.get("romaji") or titles.get("native") or ""


def _creators(media: dict) -> str | None:
    names = [
        edge["node"]["name"]["full"]
        for edge in (media.get("staff") or {}).get("edges", [])
        if (edge.get("role") or "").split("(")[0].strip().lower() in CREATOR_ROLES
        and edge.get("node", {}).get("name", {}).get("full")
    ]
    return ", ".join(dict.fromkeys(names)) or None


def _year(media: dict) -> int | None:
    return (media.get("startDate") or {}).get("year")


def _cover(media: dict, sizes: tuple[str, ...]) -> str | None:
    images = media.get("coverImage") or {}
    return next((images[s] for s in sizes if images.get(s)), None)


def search(query: str) -> list[SearchHit]:
    data = _post(SEARCH_QUERY, {"search": query, "perPage": SEARCH_FETCH})
    results = [
        m
        for m in (data.get("Page") or {}).get("media", [])
        if m.get("countryOfOrigin") != "JP"
    ][:SEARCH_LIMIT]
    return [
        SearchHit(
            source=MediaSource.anilist,
            external_id=str(m["id"]),
            type=MediaType.webtoon,
            title=_title(m),
            year=_year(m),
            creators=_creators(m),
            thumb_url=_cover(m, ("medium", "large")),
        )
        for m in results
    ]


def details(external_id: str) -> Details:
    if not MEDIA_ID.match(external_id):
        raise SourceError(f"Not an AniList id: {external_id}")
    try:
        media = _post(DETAILS_QUERY, {"id": int(external_id)}).get("Media")
    except NotAtSourceError:
        media = None
    if not media:
        raise SourceError(f"No AniList entry {external_id}")
    title = _title(media)
    native = (media.get("title") or {}).get("native")
    return Details(
        type=MediaType.webtoon,
        title=title,
        original_title=native if native and native != title else None,
        year=_year(media),
        creators=_creators(media),
        genres=media.get("genres") or [],
        synopsis=plain_text(media.get("description")),
        chapter_count=media.get("chapters") or None,
        cover_url=_cover(media, ("extraLarge", "large", "medium")),
    )
