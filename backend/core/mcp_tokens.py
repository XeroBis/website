"""Personal MCP tokens: creation, lookup and effective access.

See data-model.md `core.mcp_tokens` and features.md "Auth". A token is
`abm_` + 32 random bytes; only its SHA-256 is stored (a fast hash is enough
for 256 bits of randomness, and lets the lookup go through a unique index).
"""

import hashlib
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import ColumnElement, and_, func, select
from sqlalchemy.orm import Session

from core.mcp_catalog import Access
from core.models import McpToken, User

TOKEN_PREFIX = "abm_"
TOKEN_LIFETIME = timedelta(days=30)
MAX_ACTIVE_TOKENS = 5


@dataclass(frozen=True, slots=True, kw_only=True)
class McpAccess:
    """Who an MCP request acts for, and on which apps (scopes ∩ grants)."""

    user: User
    token_id: int
    scopes: dict[str, Access]

    def can_read(self, app: str) -> bool:
        return app in self.scopes

    def can_write(self, app: str) -> bool:
        return self.scopes.get(app) == "write"


def new_token() -> str:
    return TOKEN_PREFIX + secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def is_active(now: datetime | None = None) -> ColumnElement[bool]:
    """SQL filter: not revoked and not expired."""
    return and_(
        McpToken.revoked_at.is_(None),
        McpToken.expires_at > (now or func.now()),
    )


def count_active(db: Session, user_id: int) -> int:
    return db.scalar(
        select(func.count())
        .select_from(McpToken)
        .where(McpToken.user_id == user_id, is_active())
    )


def effective_scopes(user: User, scopes: dict[str, str]) -> dict[str, Access]:
    """The token's scopes the user still has the app grant for."""
    return {app: level for app, level in scopes.items() if user.can_use(app)}


def authenticate(db: Session, token: str) -> McpAccess | None:
    """The access a bearer token gives, or None if it gives none.

    None for an unknown, expired or revoked token, and for a user who lost the
    MCP grant. On success the token's `last_used_at` is set and committed.
    """
    if not token.startswith(TOKEN_PREFIX):
        return None
    now = datetime.now(UTC)
    row = db.scalar(
        select(McpToken).where(McpToken.token_hash == hash_token(token), is_active(now))
    )
    if row is None:
        return None
    user = db.get(User, row.user_id)
    if user is None or not user.mcp:
        return None
    row.last_used_at = now
    db.commit()
    return McpAccess(
        user=user, token_id=row.id, scopes=effective_scopes(user, row.scopes)
    )
