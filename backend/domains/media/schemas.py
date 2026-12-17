"""Request/response bodies of `/api/media` (see features.md "Media")."""

from datetime import date, datetime, timedelta
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from core.mcp_answers import McpAnswer
from domains.media import sources
from domains.media.models import EntryStatus, MediaSource, MediaType

Rating = Annotated[int, Field(ge=1, le=10)]
NonEmpty = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
LibrarySort = Literal["added", "title", "year", "rating", "finished"]
Shelf = Literal["books", "videos", "webtoons"]
JournalEvent = Literal["started", "finished"]

SHELF_TYPES: dict[str, tuple[MediaType, ...]] = {
    "books": (MediaType.book,),
    "videos": (MediaType.film, MediaType.series),
    "webtoons": (MediaType.webtoon,),
}
OWNED_BOOKS_ONLY = "Only books can be owned"
SERIES_BOOKS_ONLY = "Only books can be in a series"
FUTURE_DATE = "A read or watch can't start or finish in the future"
Chapter = Annotated[int, Field(ge=0, le=9999)]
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


class SessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    started_on: date | None
    finished_on: date | None
    undated: bool


class EntrySummary(BaseModel):
    id: int
    status: EntryStatus
    rating: int | None
    owned: bool
    current_season: int | None
    current_episode: int | None
    current_chapter: int | None
    series_id: int | None
    series_name: str | None
    series_volume: int | None
    added_at: datetime
    updated_at: datetime
    last_finished_on: date | None
    # Series and webtoons: null when episode counts (or the chapter total)
    # aren't known.
    progress: SeriesProgress | None
    # Series only: on the last known episode, so Finish replaces +1 episode.
    at_last_known_episode: bool
    item: MediaItemOut


class EntryDetail(EntrySummary):
    notes: str | None
    sessions: list[SessionOut]


class EntryUpdate(BaseModel):
    """Partial update: only the fields sent are changed (null clears)."""

    rating: Rating | None = None
    notes: str | None = None
    owned: bool | None = None
    current_season: Annotated[int, Field(ge=1, le=999)] | None = None
    current_episode: Annotated[int, Field(ge=0, le=9999)] | None = None
    current_chapter: Chapter | None = None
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


class SessionIn(BaseModel):
    started_on: date | None = None
    finished_on: date | None = None
    # Finished on an unknown date (a finish date clears it).
    undated: bool = False

    @model_validator(mode="after")
    def _finish_after_start(self):
        # Tomorrow still passes: the server's date (UTC) can be a day behind
        # the reader's.
        latest = date.today() + timedelta(days=1)
        if any(
            d is not None and d > latest for d in (self.started_on, self.finished_on)
        ):
            raise ValueError(FUTURE_DATE)
        if self.started_on and self.finished_on and self.finished_on < self.started_on:
            raise ValueError("finished_on must not be before started_on")
        if self.finished_on is not None:
            self.undated = False
        return self


class JournalEntry(BaseModel):
    """One start or finish of a session, for the journal."""

    date: date
    event: JournalEvent
    session_id: int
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
    last_finished_on: date | None = None


class SessionBrief(McpAnswer):
    id: int
    started_on: date | None = None
    finished_on: date | None = None
    # Only when true: finished on an unknown date.
    undated: bool | None = None


class EntryChanged(EntryBrief):
    """An entry after a write tool changed it: everything but the synopses,
    which a model calling +1 chapter again and again doesn't need to reread
    (media_get_entry gives them)."""

    runtime_minutes: int | None = None
    isbn: str | None = None
    season_episode_counts: list[int] | None = None
    chapter_count: int | None = None
    notes: str | None = None
    sessions: list[SessionBrief]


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
    event: JournalEvent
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
