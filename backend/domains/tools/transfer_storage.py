"""Where Transfer's files live on disk (TOOLS_DATA_DIR, see data-model.md
"Transfer storage"): `transfer/<user_id>/<storage_key>`, written first as
`transfer/<user_id>/.upload-<uuid>` and renamed into place once complete."""

import logging
import unicodedata
import uuid
from pathlib import Path, PurePath

from sqlalchemy import select

from core.config import settings
from core.database import SessionLocal
from domains.tools.models import TransferFile

log = logging.getLogger(__name__)

UPLOAD_PREFIX = ".upload-"
MAX_NAME = 255


def root() -> Path:
    return Path(settings.tools_data_dir) / "transfer"


def user_dir(user_id: int) -> Path:
    return root() / str(user_id)


def file_path(user_id: int, storage_key: uuid.UUID) -> Path:
    return user_dir(user_id) / str(storage_key)


def clean_name(raw: str) -> str:
    """The name without any folder part or control characters, trimmed, at
    most 255 characters (the extension kept when cut). Empty if nothing is
    left."""
    name = raw.replace("\\", "/").rsplit("/", 1)[-1]
    name = "".join(c for c in name if unicodedata.category(c)[0] != "C").strip()
    if name in (".", ".."):
        return ""
    if len(name) > MAX_NAME:
        suffix = PurePath(name).suffix
        if len(suffix) > 20:
            suffix = ""
        name = name[: MAX_NAME - len(suffix)].rstrip() + suffix
    return name


def sweep_orphans() -> int:
    """Delete files with no `transfer_files` row and leftover partial
    uploads (run at startup). Returns how many files were removed."""
    base = root()
    if not base.is_dir():
        return 0
    with SessionLocal() as db:
        known = {
            (user_id, str(key))
            for user_id, key in db.execute(
                select(TransferFile.user_id, TransferFile.storage_key)
            )
        }
    removed = 0
    for folder in base.iterdir():
        if not folder.is_dir():
            folder.unlink(missing_ok=True)
            removed += 1
            continue
        for path in folder.iterdir():
            owner = int(folder.name) if folder.name.isdigit() else None
            if path.is_file() and (owner, path.name) in known:
                continue
            if path.is_dir():
                continue
            path.unlink(missing_ok=True)
            removed += 1
        if not any(folder.iterdir()):
            folder.rmdir()
    if removed:
        log.info("Transfer: removed %d orphan file(s)", removed)
    return removed
