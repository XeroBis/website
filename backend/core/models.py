"""Tables in the `core` schema, shared by every app (see data-model.md)."""

from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from core.database import Base

LANGUAGES = ("en", "fr")
DEFAULT_LANGUAGE = "fr"
THEMES = ("system", "light", "dark")
DEFAULT_THEME = "system"
# Apps access is granted to, per user (`core.user_apps`). The auth app is
# open to any logged-in user; the portfolio is public and its grant only
# allows editing projects.
APPS = ("portfolio", "workout", "cards", "media", "tools")
# `user_apps` also holds the MCP grant, which is not an app: it lets the user
# create personal MCP tokens (see features.md "Auth", `/mcp`).
MCP_GRANT = "mcp"
GRANTS = (*APPS, MCP_GRANT)


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(f"language IN {LANGUAGES}", name="language"),
        CheckConstraint(f"theme IN {THEMES}", name="theme"),
        {"schema": "core"},
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    # Always stored lowercased (see domains/auth/schemas.py), so uniqueness
    # is case-insensitive.
    email: Mapped[str] = mapped_column(Text, unique=True)
    hashed_password: Mapped[str] = mapped_column(Text)
    pseudo: Mapped[str] = mapped_column(Text)
    language: Mapped[str] = mapped_column(
        Text, default=DEFAULT_LANGUAGE, server_default=DEFAULT_LANGUAGE
    )
    theme: Mapped[str] = mapped_column(
        Text, default=DEFAULT_THEME, server_default=DEFAULT_THEME
    )
    is_admin: Mapped[bool] = mapped_column(default=False, server_default="false")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    app_grants: Mapped[list[UserApp]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, lazy="selectin"
    )

    @property
    def apps(self) -> list[str]:
        """The apps this user can use: every app for an admin, else the grants."""
        if self.is_admin:
            return list(APPS)
        granted = {grant.app for grant in self.app_grants}
        return [app for app in APPS if app in granted]

    def can_use(self, app: str) -> bool:
        return app in self.apps

    @property
    def mcp(self) -> bool:
        """May use the MCP (create tokens): always for an admin, else the grant."""
        return self.is_admin or any(g.app == MCP_GRANT for g in self.app_grants)


class UserApp(Base):
    """Access grant: `user_id` may use `app` (or the MCP). No row, no access."""

    __tablename__ = "user_apps"
    __table_args__ = (
        CheckConstraint(f"app IN {GRANTS}", name="app"),
        {"schema": "core"},
    )

    user_id: Mapped[int] = mapped_column(
        ForeignKey("core.users.id", ondelete="CASCADE"), primary_key=True
    )
    app: Mapped[str] = mapped_column(Text, primary_key=True)


class RevokedToken(Base):
    """JWT `jti` denylist: logged-out and rotated tokens, until they expire."""

    __tablename__ = "revoked_tokens"
    __table_args__ = {"schema": "core"}

    id: Mapped[int] = mapped_column(primary_key=True)
    jti: Mapped[str] = mapped_column(Text, unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class McpToken(Base):
    """Personal bearer token for the MCP server. Only its SHA-256 is stored.

    `scopes` maps an app to `"read"` or `"write"` (write includes read). A
    request's access is these scopes intersected with the user's current grants
    (see core/mcp_tokens.py).
    """

    __tablename__ = "mcp_tokens"
    __table_args__ = (
        CheckConstraint("char_length(label) BETWEEN 1 AND 50", name="label"),
        Index("ix_mcp_tokens_user_id", "user_id"),
        {"schema": "core"},
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("core.users.id", ondelete="CASCADE")
    )
    label: Mapped[str] = mapped_column(Text)
    token_hash: Mapped[str] = mapped_column(Text, unique=True)
    scopes: Mapped[dict[str, str]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
