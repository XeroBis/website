"""Tables in the `media` schema: shared catalog, per-user library, viewings and
cached covers (see data-model.md `media`)."""

import enum
from datetime import date, datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    LargeBinary,
    SmallInteger,
    Text,
    UniqueConstraint,
    exists,
    false,
    func,
    select,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, column_property, mapped_column, relationship

from core.database import Base


class MediaType(enum.StrEnum):
    book = "book"
    film = "film"
    series = "series"
    webtoon = "webtoon"


class MediaSource(enum.StrEnum):
    tmdb = "tmdb"
    googlebooks = "googlebooks"
    anilist = "anilist"
    manual = "manual"


class EntryStatus(enum.StrEnum):
    want = "want"
    in_progress = "in_progress"
    done = "done"
    dropped = "dropped"


def _pg_enum(py_enum: type[enum.Enum], name: str) -> Enum:
    # The type lives in the app's schema (`media.media_type`…).
    return Enum(
        py_enum,
        name=name,
        values_callable=lambda e: [m.value for m in e],
        schema="media",
    )


class Cover(Base):
    """Cover image cached at add time (no row = generated placeholder)."""

    __tablename__ = "covers"
    __table_args__ = {"schema": "media"}

    media_item_id: Mapped[int] = mapped_column(
        ForeignKey("media.media_items.id", ondelete="CASCADE"), primary_key=True
    )
    content_type: Mapped[str] = mapped_column(Text)
    data: Mapped[bytes] = mapped_column(LargeBinary)


class MediaItem(Base):
    """Shared catalog row: one per book, film, series or webtoon, whoever added it."""

    __tablename__ = "media_items"
    __table_args__ = (
        Index(
            "uq_media_items_source_external_id",
            "source",
            "external_id",
            unique=True,
            postgresql_where=text("external_id IS NOT NULL"),
        ),
        {"schema": "media"},
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    type: Mapped[MediaType] = mapped_column(_pg_enum(MediaType, "media_type"))
    # English (or the source's default) title; `title_fr` is the French one when
    # the source has it. Display: the viewer's language, falling back to `title`.
    title: Mapped[str] = mapped_column(Text)
    title_fr: Mapped[str | None] = mapped_column(Text)
    original_title: Mapped[str | None] = mapped_column(Text)
    year: Mapped[int | None] = mapped_column(SmallInteger)
    creators: Mapped[str | None] = mapped_column(Text)
    genres: Mapped[list[str]] = mapped_column(
        ARRAY(Text), server_default=text("'{}'::text[]"), default=list
    )
    synopsis: Mapped[str | None] = mapped_column(Text)
    synopsis_fr: Mapped[str | None] = mapped_column(Text)
    runtime_minutes: Mapped[int | None] = mapped_column(SmallInteger)
    isbn: Mapped[str | None] = mapped_column(Text)
    season_episode_counts: Mapped[list[int] | None] = mapped_column(ARRAY(SmallInteger))
    # Webtoons only: total chapters, when the source knows it (finished ones).
    chapter_count: Mapped[int | None] = mapped_column(SmallInteger)
    source: Mapped[MediaSource] = mapped_column(_pg_enum(MediaSource, "media_source"))
    external_id: Mapped[str | None] = mapped_column(Text)
    created_by_user_id: Mapped[int] = mapped_column(ForeignKey("core.users.id"))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Whether a cached cover exists, without loading the bytea.
    has_cover: Mapped[bool] = column_property(
        exists(select(1).where(Cover.media_item_id == id).scalar_subquery())
    )


class BookSeries(Base):
    """A user's own grouping of books; the volumes are their library entries."""

    __tablename__ = "book_series"
    __table_args__ = (
        Index(
            "uq_book_series_user_id_name",
            "user_id",
            func.lower(text("name")),
            unique=True,
        ),
        {"schema": "media"},
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("core.users.id"))
    name: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class LibraryEntry(Base):
    """A user's relation to a catalog item: status, rating, notes, ownership."""

    __tablename__ = "library_entries"
    __table_args__ = (
        UniqueConstraint("user_id", "media_item_id"),
        # 1-10 = 0.5-5 stars (half stars)
        CheckConstraint("rating BETWEEN 1 AND 10", name="rating"),
        {"schema": "media"},
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("core.users.id"))
    media_item_id: Mapped[int] = mapped_column(ForeignKey("media.media_items.id"))
    status: Mapped[EntryStatus] = mapped_column(
        _pg_enum(EntryStatus, "entry_status"),
        default=EntryStatus.want,
        server_default=EntryStatus.want.value,
    )
    rating: Mapped[int | None] = mapped_column(SmallInteger)
    notes: Mapped[str | None] = mapped_column(Text)
    # Books only: a paper copy (always false for films and series).
    owned: Mapped[bool] = mapped_column(default=False, server_default=false())
    # Which time through a series or webtoon this is: watching it again starts
    # run 2, and progress only counts that run's viewings. Always 1 otherwise.
    run: Mapped[int] = mapped_column(SmallInteger, default=1, server_default=text("1"))
    # Books only: the user's series and the volume number in it.
    series_id: Mapped[int | None] = mapped_column(
        ForeignKey("media.book_series.id", ondelete="SET NULL"), index=True
    )
    series_volume: Mapped[int | None] = mapped_column(SmallInteger)
    added_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    media_item: Mapped[MediaItem] = relationship(lazy="joined")
    series: Mapped[BookSeries | None] = relationship(lazy="joined")
    viewings: Mapped[list[Viewing]] = relationship(
        back_populates="entry",
        cascade="all, delete-orphan",
        passive_deletes=True,
        # Latest first, unknown dates last.
        order_by="(Viewing.run.desc(), Viewing.viewed_on.desc().nulls_last(), "
        "Viewing.season.desc(), Viewing.episode.desc(), Viewing.chapter.desc(), "
        "Viewing.id.desc())",
    )


class Viewing(Base):
    """Something finished on a day: a film, a book, one episode, or a webtoon's
    chapters up to `chapter`. A series or webtoon row with neither is the whole
    of it, finished without its episodes or chapters being known."""

    __tablename__ = "viewings"
    __table_args__ = (
        CheckConstraint("(season IS NULL) = (episode IS NULL)", name="episode"),
        CheckConstraint("chapter IS NULL OR episode IS NULL", name="one_kind"),
        {"schema": "media"},
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    library_entry_id: Mapped[int] = mapped_column(
        ForeignKey("media.library_entries.id", ondelete="CASCADE"), index=True
    )
    # Null = seen, but when is unknown.
    viewed_on: Mapped[date | None]
    run: Mapped[int] = mapped_column(SmallInteger, default=1, server_default=text("1"))
    # Series only.
    season: Mapped[int | None] = mapped_column(SmallInteger)
    episode: Mapped[int | None] = mapped_column(SmallInteger)
    # Webtoons only: the last chapter read that day; the first one follows the
    # previous row's.
    chapter: Mapped[int | None] = mapped_column(SmallInteger)

    entry: Mapped[LibraryEntry] = relationship(back_populates="viewings")
