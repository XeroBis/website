"""Request/response bodies of `/api/media` (see features.md "Media")."""

from datetime import date, datetime, timedelta
from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)

from core.mcp_answers import McpAnswer
from domains.media import sources
from domains.media.models import EntryStatus, MediaSource, MediaType

Rating = Annotated[int, Field(ge=1, le=10)]
NonEmpty = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
LibrarySort = Literal["added", "title", "year", "rating", "finished"]
Shelf = Literal["books", "videos", "webtoons"]

SHELF_TYPES: dict[str, tuple[MediaType, ...]] = {
    "books": (MediaType.book,),
    "videos": (MediaType.film, MediaType.series),
    "webtoons": (MediaType.webtoon,),
}
OWNED_BOOKS_ONLY = "Only books can be owned"
SERIES_BOOKS_ONLY = "Only books can be in a series"
FUTURE_DATE = "A read or watch can't be in the future"
Chapter = Annotated[int, Field(ge=1, le=9999)]
Volume = Annotated[int, Field(ge=0, le=9999)]
SeriesName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
]


class _AddOptions(BaseModel):
    """Options shared by both add routes."""

    type: MediaType
    status: EntryStatus = EntryStatus.want
    # With status done: the read has no date.
    undated: bool = False
    owned: bool = False
    series_id: int | None = None
    series_volume: Volume | None = None

    @model_validator(mode="after")
    def _check_options(self):
        book = self.type == MediaType.book
        if self.owned and not book:
            raise ValueError(OWNED_BOOKS_ONLY)
        if (self.series_id is not None or self.series_volume is not None) and not book:
            raise ValueError(SERIES_BOOKS_ONLY)
        if self.undated and self.status != EntryStatus.done:
            raise ValueError("undated is only for a finished read")
        return self


class SearchResult(BaseModel):
    source: MediaSource
    external_id: str
    type: MediaType
    title: str
    year: int | None
    creators: str | None
    thumb_url: str | None
    # Google Books only.
    publisher: str | None = None
    language: str | None = None
    isbn: str | None = None
    # Set when this result is already in the user's library.
    library_entry_id: int | None = None
    library_status: EntryStatus | None = None
    library_owned: bool | None = None
    library_series_id: int | None = None


class AddFromSearch(_AddOptions):
    source: Literal[MediaSource.tmdb, MediaSource.googlebooks, MediaSource.anilist]
    external_id: NonEmpty

    @model_validator(mode="after")
    def _source_matches_type(self):
        if self.source != sources.source_for(self.type):
            raise ValueError(
                "Books come from Google Books, films and series from TMDB, "
                "webtoons from AniList"
            )
        return self


class AddManual(_AddOptions):
    title: NonEmpty
    creators: str | None = None
    year: Annotated[int, Field(ge=0, le=9999)] | None = None
    genres: list[NonEmpty] = []


class MediaItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    type: MediaType
    title: str
    title_fr: str | None
    original_title: str | None
    year: int | None
    creators: str | None
    genres: list[str]
    synopsis: str | None
    synopsis_fr: str | None
    runtime_minutes: int | None
    isbn: str | None
    season_episode_counts: list[int] | None
    chapter_count: int | None
    source: MediaSource
    external_id: str | None
    has_cover: bool
    # Changes with the cover (the cover URL is cached as immutable).
    updated_at: datetime


class SeriesProgress(BaseModel):
    """Episodes of a series, or chapters of a webtoon: done out of total."""

    watched: int
    total: int


class EpisodeRef(BaseModel):
    season: Annotated[int, Field(ge=1, le=999)]
    episode: Annotated[int, Field(ge=1, le=9999)]


class ViewingOut(BaseModel):
    """A film, book, episode or run of chapters, and the day it was finished
    (null = unknown)."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    viewed_on: date | None
    run: int
    season: int | None
    episode: int | None
    chapter: int | None


class EntrySummary(BaseModel):
    id: int
    status: EntryStatus
    rating: int | None
    owned: bool
    # Which time through a series or webtoon; the fields below are about it.
    run: int
    current_season: int | None
    current_episode: int | None
    current_chapter: int | None
    # Series only: null when nothing known is left to watch.
    next_episode: EpisodeRef | None
    series_id: int | None
    series_name: str | None
    series_volume: int | None
    added_at: datetime
    updated_at: datetime
    last_viewed_on: date | None
    # Series and webtoons: null when episode counts (or the chapter total)
    # aren't known.
    progress: SeriesProgress | None
    item: MediaItemOut


class EntryDetail(EntrySummary):
    notes: str | None
    viewings: list[ViewingOut]


class EntryUpdate(BaseModel):
    """Partial update: only the fields sent are changed (null clears)."""

    rating: Rating | None = None
    notes: str | None = None
    owned: bool | None = None
    series_id: int | None = None
    series_volume: Volume | None = None


def _blank_to_none(value: str | None) -> str | None:
    return (value or "").strip() or None


class BookDetailsIn(BaseModel):
    """A book's catalog fields, edited by hand (full replace; blank = none)."""

    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
    ]
    creators: Annotated[str, StringConstraints(max_length=500)] | None = None
    year: Annotated[int, Field(ge=0, le=9999)] | None = None
    isbn: Annotated[str, StringConstraints(max_length=30)] | None = None
    genres: Annotated[
        list[Annotated[str, StringConstraints(max_length=100)]], Field(max_length=20)
    ] = []
    synopsis: Annotated[str, StringConstraints(max_length=10000)] | None = None

    @model_validator(mode="after")
    def _normalize(self):
        self.creators = _blank_to_none(self.creators)
        self.synopsis = _blank_to_none(self.synopsis)
        isbn = _blank_to_none(self.isbn)
        if isbn is not None:
            isbn = sources.normalize_isbn(isbn)
            if isbn is None:
                raise ValueError("Not a valid ISBN")
        self.isbn = isbn
        self.genres = list(dict.fromkeys(g.strip() for g in self.genres if g.strip()))
        return self


def _not_in_future(day: date | None) -> date | None:
    # Tomorrow still passes: the server's date (UTC) can be a day behind the
    # reader's.
    if day is not None and day > date.today() + timedelta(days=1):
        raise ValueError(FUTURE_DATE)
    return day


# Null = unknown; required, so that an unknown date is said, not forgotten.
ViewedOn = Annotated[date | None, AfterValidator(_not_in_future)]


class ViewingIn(BaseModel):
    """A film or book needs only the date, a series its episodes, a webtoon the
    last chapter read."""

    viewed_on: ViewedOn
    episodes: Annotated[list[EpisodeRef], Field(max_length=2000)] = []
    # Also the episodes not watched yet before the last one given.
    with_earlier: bool = False
    chapter: Chapter | None = None


class ViewingUpdate(BaseModel):
    viewed_on: ViewedOn


class ChapterRange(BaseModel):
    first: int
    last: int


class JournalEntry(BaseModel):
    """What was read or watched of one entry on one day."""

    date: date
    # A film or book, or the day a series or webtoon was finished.
    finished: bool
    episodes: list[EpisodeRef]
    chapters: ChapterRange | None
    entry: EntrySummary


class CoverFromUrl(BaseModel):
    url: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)
    ]


class SeriesIn(BaseModel):
    name: SeriesName


class SeriesOut(BaseModel):
    id: int
    name: str
    volumes: int
    read: int
    owned: int
    cover_item: MediaItemOut | None


class SeriesDetail(SeriesOut):
    entries: list[EntrySummary]


# ── MCP answers ──────────────────────────────────────────────────────────────
# Compact on purpose: a model reading a whole library needs no cover flags,
# timestamps or source ids, and a synopsis only for one entry. Null fields are
# left out (`McpAnswer`), hence the `None` defaults.


class EntryBrief(McpAnswer):
    id: int
    type: MediaType
    title: str
    title_fr: str | None = None
    original_title: str | None = None
    year: int | None = None
    creators: str | None = None
    genres: list[str]
    status: EntryStatus
    # 1–10.
    rating: int | None = None
    # Books only: nothing else can be owned.
    owned: bool | None = None
    series_id: int | None = None
    series_name: str | None = None
    series_volume: int | None = None
    current_season: int | None = None
    current_episode: int | None = None
    current_chapter: int | None = None
    progress: SeriesProgress | None = None
    added_on: date
    last_viewed_on: date | None = None


class ViewingBrief(McpAnswer):
    id: int
    # Left out when unknown.
    viewed_on: date | None = None
    # Left out the first time through.
    run: int | None = None
    season: int | None = None
    episode: int | None = None
    chapter: int | None = None


class EntryChanged(EntryBrief):
    """An entry after a write tool changed it: everything but the synopses,
    which a model calling +1 chapter again and again doesn't need to reread
    (media_get_entry gives them)."""

    runtime_minutes: int | None = None
    isbn: str | None = None
    season_episode_counts: list[int] | None = None
    chapter_count: int | None = None
    notes: str | None = None
    viewings: list[ViewingBrief]


class EntryFull(EntryChanged):
    synopsis: str | None = None
    synopsis_fr: str | None = None


class LibraryPage(McpAnswer):
    total: int
    offset: int
    # Left out on the last page.
    next_offset: int | None = None
    entries: list[EntryBrief]


class GenreList(McpAnswer):
    total: int
    genres: list[str]


class SeriesBrief(McpAnswer):
    id: int
    name: str
    volumes: int
    read: int
    owned: int


class SeriesList(McpAnswer):
    total: int
    series: list[SeriesBrief]


class SeriesWithEntries(SeriesBrief):
    entries: list[EntryBrief]


class EntryRef(McpAnswer):
    """An entry named in the journal: media_get_entry gives the rest."""

    id: int
    type: MediaType
    title: str
    rating: int | None = None


class JournalEventBrief(McpAnswer):
    date: date
    finished: bool
    episodes: list[EpisodeRef] | None = None
    chapters: ChapterRange | None = None
    entry: EntryRef


class JournalBrief(McpAnswer):
    # Finishes in the period, per media type.
    finished: dict[MediaType, int]
    events: list[JournalEventBrief]


class SearchHit(McpAnswer):
    """A catalog search result: `type` and `external_id` add it."""

    type: MediaType
    external_id: str
    title: str
    year: int | None = None
    creators: str | None = None
    # Google Books only.
    publisher: str | None = None
    language: str | None = None
    isbn: str | None = None
    # Set when it is already in the library.
    library_entry_id: int | None = None
    library_status: EntryStatus | None = None


class SearchHits(McpAnswer):
    results: list[SearchHit]


class AddedEntry(McpAnswer):
    # False: it was already in the library, and is left unchanged.
    created: bool
    entry: EntryChanged
