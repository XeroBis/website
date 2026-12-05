"""`/api/tools/transfer`: files and texts the user moves between their own
devices (features.md "Tools", `/transfer`).

Every route needs the `tools` app and only sees the user's own rows: anyone
else's id is a 404. Files are uploaded one per request as the raw body and
streamed to disk (transfer_storage), counted against the size limit and the
quota as they arrive.
"""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from core.database import get_db
from core.deps import require_app
from core.models import User
from domains.tools import schemas
from domains.tools import transfer_storage as storage
from domains.tools.models import TransferFile, TransferSnippet

router = APIRouter(prefix="/api/tools/transfer", tags=["tools"])

tools_user = require_app("tools")

MAX_FILE = 500 * 1024 * 1024
QUOTA = 5 * 1024 * 1024 * 1024
DEFAULT_TYPE = "application/octet-stream"


def _used(db: Session, user_id: int) -> int:
    return db.scalar(
        select(func.coalesce(func.sum(TransferFile.size), 0)).where(
            TransferFile.user_id == user_id
        )
    )


def _too_big() -> HTTPException:
    return HTTPException(
        status.HTTP_413_CONTENT_TOO_LARGE, "Files are limited to 500 MB"
    )


def _over_quota() -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, "Storage full (5 GB)")


def _get_file(db: Session, user: User, file_id: int) -> TransferFile:
    row = db.get(TransferFile, file_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
    return row


@router.get("", response_model=schemas.TransferList)
def list_transfer(user: User = Depends(tools_user), db: Session = Depends(get_db)):
    files = db.scalars(select(TransferFile).where(TransferFile.user_id == user.id))
    snippets = db.scalars(
        select(TransferSnippet).where(TransferSnippet.user_id == user.id)
    )
    items = [schemas.TransferFileOut.model_validate(f) for f in files] + [
        schemas.TransferSnippetOut.model_validate(s) for s in snippets
    ]
    items.sort(key=lambda i: (i.created_at, i.kind == "file", i.id), reverse=True)
    return schemas.TransferList(items=items, used=_used(db, user.id), quota=QUOTA)


@router.post("/files", response_model=schemas.TransferFileOut, status_code=201)
async def upload_file(
    request: Request,
    name: str = Query(max_length=4096),
    user: User = Depends(tools_user),
    db: Session = Depends(get_db),
):
    """The file as the raw body; `Content-Length` required."""
    clean = storage.clean_name(name)
    if not clean:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The file needs a name")
    try:
        length = int(request.headers["content-length"])
    except KeyError, ValueError:
        raise HTTPException(
            status.HTTP_411_LENGTH_REQUIRED, "Content-Length required"
        ) from None
    if length <= 0:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The file is empty")
    if length > MAX_FILE:
        raise _too_big()
    user_id = user.id
    used = await run_in_threadpool(_used, db, user_id)
    if used + length > QUOTA:
        raise _over_quota()
    content_type = (request.headers.get("content-type") or "").strip()[:255]
    # Not held for the whole upload, which can take minutes.
    await run_in_threadpool(db.close)

    folder = storage.user_dir(user_id)
    await run_in_threadpool(folder.mkdir, parents=True, exist_ok=True)
    key = uuid.uuid4()
    final = storage.file_path(user_id, key)
    partial = folder / f"{storage.UPLOAD_PREFIX}{uuid.uuid4().hex}"
    received = 0
    try:
        with partial.open("wb") as out:
            async for chunk in request.stream():
                received += len(chunk)
                if received > MAX_FILE:
                    raise _too_big()
                if used + received > QUOTA:
                    raise _over_quota()
                await run_in_threadpool(out.write, chunk)
        if received == 0:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "The file is empty")
        await run_in_threadpool(partial.rename, final)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise

    def save() -> TransferFile:
        # The user row locked, so two uploads at once can't both pass the
        # quota.
        db.execute(select(User.id).where(User.id == user_id).with_for_update())
        if _used(db, user_id) + received > QUOTA:
            raise _over_quota()
        row = TransferFile(
            user_id=user_id,
            name=clean,
            size=received,
            content_type=content_type or DEFAULT_TYPE,
            storage_key=key,
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        return row

    try:
        return await run_in_threadpool(save)
    except BaseException:
        await run_in_threadpool(db.rollback)
        final.unlink(missing_ok=True)
        raise


@router.get("/files/{file_id}")
def download_file(
    file_id: int, user: User = Depends(tools_user), db: Session = Depends(get_db)
):
    """Always a download: never served inline, so an uploaded HTML or SVG
    can't run on the site's origin."""
    row = _get_file(db, user, file_id)
    path = storage.file_path(row.user_id, row.storage_key)
    if not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
    return FileResponse(
        path,
        media_type=DEFAULT_TYPE,
        filename=row.name,
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private"},
    )


@router.delete("/files/{file_id}", status_code=204)
def delete_file(
    file_id: int, user: User = Depends(tools_user), db: Session = Depends(get_db)
):
    row = _get_file(db, user, file_id)
    path = storage.file_path(row.user_id, row.storage_key)
    db.delete(row)
    db.commit()
    path.unlink(missing_ok=True)


@router.post("/snippets", response_model=schemas.TransferSnippetOut, status_code=201)
def create_snippet(
    body: schemas.SnippetIn,
    user: User = Depends(tools_user),
    db: Session = Depends(get_db),
):
    snippet = TransferSnippet(user_id=user.id, text=body.text)
    db.add(snippet)
    db.commit()
    db.refresh(snippet)
    return snippet


@router.delete("/snippets/{snippet_id}", status_code=204)
def delete_snippet(
    snippet_id: int, user: User = Depends(tools_user), db: Session = Depends(get_db)
):
    snippet = db.get(TransferSnippet, snippet_id)
    if snippet is None or snippet.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Text not found")
    db.delete(snippet)
    db.commit()
