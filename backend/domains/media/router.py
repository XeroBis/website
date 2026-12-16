"""`/api/media`: search, library, sessions and covers.

Every route needs the `media` app (`require_app`), and every library route is
scoped to the current user: anyone else's entry is a 404.
"""

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Literal

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
    status,
)
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import func
from sqlalchemy.orm import Session

from core.database import get_db
from core.deps import require_app
from core.models import User
from domains.media import covers, editing, library, rules, schemas, sources
from domains.media.models import (
    Cover,
    EntryStatus,
    LibraryEntry,
    MediaType,
)

router = APIRouter(prefix="/api/media", tags=["media"])

# A session with the `media` app (or admin), plus CSRF on unsafe methods.
media_user = require_app("media")


# ── helpers ──────────────────────────────────────────────────────────────────


@contextmanager
def _http_errors() -> Iterator[None]:
    """The service's refusals as HTTP errors, their message as `detail`."""
    try:
        yield
    except library.NotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (rules.RuleError, editing.ConflictError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except editing.InvalidError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except sources.SourceError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


def _get_entry(db: Session, user: User, entry_id: int) -> LibraryEntry:
    with _http_errors():
        return library.find_entry(db, user, entry_id)


# ── search & add ─────────────────────────────────────────────────────────────


@router.get("/search", response_model=list[schemas.SearchResult])
def search(
    type: MediaType,
    q: str | None = Query(default=None, min_length=1, max_length=200),
    isbn: str | None = Query(default=None, max_length=30),
    page: int = Query(default=1, ge=1, le=100),
    lang: Literal["en", "fr"] | None = None,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    """See `editing.search`."""
    with _http_errors():
        return editing.search(db, user, type=type, q=q, isbn=isbn, page=page, lang=lang)


@router.post("/library/from-search", response_model=schemas.EntryDetail)
def add_from_search(
    body: schemas.AddFromSearch,
    response: Response,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    """201 with the new entry, or 200 with the existing one if it's already in
    the library."""
    with _http_errors():
        entry, created = editing.add_from_search(db, user, body)
    if created:
        response.status_code = status.HTTP_201_CREATED
    return entry


@router.post(
    "/library/manual",
    response_model=schemas.EntryDetail,
    status_code=status.HTTP_201_CREATED,
)
def add_manual(
    body: schemas.AddManual,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    with _http_errors():
        return editing.add_manual(db, user, body)


# ── library ──────────────────────────────────────────────────────────────────


@router.get("/library", response_model=list[schemas.EntrySummary])
def list_library(
    shelf: schemas.Shelf | None = None,
    type: MediaType | None = None,
    status: EntryStatus | None = None,
    owned: bool | None = None,
    genre: str | None = None,
    q: str | None = None,
    sort: schemas.LibrarySort = "added",
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    return library.list_library(
        db,
        user,
        shelf=shelf,
        type=type,
        status=status,
        owned=owned,
        genre=genre,
        q=q,
        sort=sort,
    )


@router.get("/library/genres", response_model=list[str])
def library_genres(
    shelf: schemas.Shelf | None = None,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    """Distinct genres across the user's library (or one shelf), for the genre
    filter."""
    return library.library_genres(db, user, shelf)


@router.get("/library/{entry_id}", response_model=schemas.EntryDetail)
def get_entry(
    entry_id: int,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    with _http_errors():
        return library.get_entry(db, user, entry_id)


@router.patch("/library/{entry_id}", response_model=schemas.EntryDetail)
def update_entry(
    entry_id: int,
    body: schemas.EntryUpdate,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    with _http_errors():
        return editing.update_entry(db, user, entry_id, body)


@router.put("/library/{entry_id}/item", response_model=schemas.EntryDetail)
def edit_book_details(
    entry_id: int,
    body: schemas.BookDetailsIn,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    """Edits the book's shared catalog row, for everyone who has it."""
    with _http_errors():
        return editing.edit_book_details(db, user, entry_id, body)


@router.delete("/library/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_entry(
    entry_id: int,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    """Deletes the entry and its sessions; the catalog item stays."""
    with _http_errors():
        editing.delete_entry(db, user, entry_id)


# ── status actions ───────────────────────────────────────────────────────────


@router.post("/library/{entry_id}/start", response_model=schemas.EntryDetail)
def start(
    entry_id: int,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    with _http_errors():
        return editing.start(db, user, entry_id)


@router.post("/library/{entry_id}/finish", response_model=schemas.EntryDetail)
def finish(
    entry_id: int,
    undated: bool = False,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    """`undated`: finished on an unknown date."""
    with _http_errors():
        return editing.finish(db, user, entry_id, undated)


@router.post("/library/{entry_id}/drop", response_model=schemas.EntryDetail)
def drop(
    entry_id: int,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    with _http_errors():
        return editing.drop(db, user, entry_id)


@router.post("/library/{entry_id}/next-episode", response_model=schemas.EntryDetail)
def next_episode(
    entry_id: int,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    with _http_errors():
        return editing.next_episode(db, user, entry_id)


@router.post("/library/{entry_id}/next-chapter", response_model=schemas.EntryDetail)
def next_chapter(
    entry_id: int,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    with _http_errors():
        return editing.next_chapter(db, user, entry_id)


# ── sessions ─────────────────────────────────────────────────────────────────


@router.post(
    "/library/{entry_id}/sessions",
    response_model=schemas.EntryDetail,
    status_code=status.HTTP_201_CREATED,
)
def add_session(
    entry_id: int,
    body: schemas.SessionIn,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    with _http_errors():
        return editing.add_session(db, user, entry_id, body)


@router.put(
    "/library/{entry_id}/sessions/{session_id}", response_model=schemas.EntryDetail
)
def update_session(
    entry_id: int,
    session_id: int,
    body: schemas.SessionIn,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    with _http_errors():
        return editing.update_session(db, user, entry_id, session_id, body)


@router.delete(
    "/library/{entry_id}/sessions/{session_id}", response_model=schemas.EntryDetail
)
def delete_session(
    entry_id: int,
    session_id: int,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    with _http_errors():
        return editing.delete_session(db, user, entry_id, session_id)


# ── series ───────────────────────────────────────────────────────────────────


@router.get("/series", response_model=list[schemas.SeriesOut])
def list_series(user: User = Depends(media_user), db: Session = Depends(get_db)):
    return library.list_series(db, user)


@router.post(
    "/series", response_model=schemas.SeriesOut, status_code=status.HTTP_201_CREATED
)
def create_series(
    body: schemas.SeriesIn,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    with _http_errors():
        return editing.create_series(db, user, body)


@router.get("/series/{series_id}", response_model=schemas.SeriesDetail)
def get_series(
    series_id: int,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    with _http_errors():
        return library.get_series(db, user, series_id)


@router.patch("/series/{series_id}", response_model=schemas.SeriesDetail)
def rename_series(
    series_id: int,
    body: schemas.SeriesIn,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    with _http_errors():
        return editing.rename_series(db, user, series_id, body)


@router.delete("/series/{series_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_series(
    series_id: int,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    """The volumes stay in the library, outside any series."""
    with _http_errors():
        editing.delete_series(db, user, series_id)


# ── journal ──────────────────────────────────────────────────────────────────


@router.get("/journal", response_model=list[schemas.JournalEntry])
def journal(
    year: int = Query(ge=1, le=9999),
    month: int | None = Query(default=None, ge=1, le=12),
    type: MediaType | None = None,
    event: schemas.JournalEvent | None = None,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    """Each session's start and finish inside the month (or the whole year),
    newest first."""
    return library.journal(db, user, year=year, month=month, type=type, event=event)


# ── covers ───────────────────────────────────────────────────────────────────


def _set_cover(
    db: Session, user: User, entry_id: int, get_image
) -> schemas.EntryDetail:
    """Replaces the entry's catalog cover, for everyone who has the item."""
    entry = _get_entry(db, user, entry_id)
    try:
        content_type, data = get_image()
    except covers.CoverError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    item = entry.media_item
    row = db.get(Cover, item.id)
    if row is None:
        db.add(Cover(media_item_id=item.id, content_type=content_type, data=data))
    else:
        row.content_type, row.data = content_type, data
    # New `updated_at` = new cover URL, past the immutable cache.
    item.updated_at = func.now()
    db.commit()
    db.expire_all()
    return library.detail(_get_entry(db, user, entry_id))


@router.put("/library/{entry_id}/cover", response_model=schemas.EntryDetail)
async def upload_cover(
    entry_id: int,
    request: Request,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    """The body is the image itself, with its `Content-Type`."""
    # Not held for the upload (see editing._item_from_source).
    await run_in_threadpool(db.close)
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > sources.MAX_COVER_BYTES:
            break
    content_type = request.headers.get("content-type")
    return await run_in_threadpool(
        _set_cover,
        db,
        user,
        entry_id,
        lambda: covers.check(content_type, bytes(data)),
    )


@router.post("/library/{entry_id}/cover/from-url", response_model=schemas.EntryDetail)
def cover_from_url(
    entry_id: int,
    body: schemas.CoverFromUrl,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    _get_entry(db, user, entry_id)  # 404 before fetching anything
    # Not held while the image downloads (see editing._item_from_source).
    db.close()
    try:
        image = covers.download(body.url)
    except covers.CoverError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return _set_cover(db, user, entry_id, lambda: image)


@router.get("/items/{media_item_id}/cover")
def cover(
    media_item_id: int,
    user: User = Depends(media_user),
    db: Session = Depends(get_db),
):
    row = db.get(Cover, media_item_id)
    if row is None:
        raise HTTPException(status_code=404, detail="No cover")
    # Its URL carries the item's `updated_at`, which a new cover changes.
    return Response(
        content=row.data,
        media_type=row.content_type,
        headers={"Cache-Control": "private, max-age=31536000, immutable"},
    )
