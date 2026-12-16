from datetime import datetime
from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StringConstraints,
)

Email = Annotated[EmailStr, AfterValidator(str.lower)]
Pseudo = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)
]
Language = Literal["en", "fr"]
Theme = Literal["system", "light", "dark"]  # core.models.THEMES
App = Literal["portfolio", "workout", "cards", "media", "tools"]  # core.models.APPS

PASSWORD_MIN_LENGTH = 12


class RegisterIn(BaseModel):
    email: Email
    password: Annotated[str, StringConstraints(min_length=PASSWORD_MIN_LENGTH)]
    pseudo: Pseudo


class LoginIn(BaseModel):
    # Not EmailStr: a malformed email is just a failed login (401), not a 422.
    email: Annotated[str, AfterValidator(str.lower)]
    password: str


class PseudoUpdate(BaseModel):
    pseudo: Pseudo


class LanguageUpdate(BaseModel):
    language: Language


class ThemeUpdate(BaseModel):
    theme: Theme


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    pseudo: str
    language: Language
    theme: Theme
    is_admin: bool
    # Effective access: every app for an admin (see User.apps).
    apps: list[App]
    # May create MCP tokens: always for an admin (see User.mcp).
    mcp: bool


class AdminUserOut(UserOut):
    created_at: datetime


class AppsUpdate(BaseModel):
    apps: list[App]


class McpUpdate(BaseModel):
    enabled: bool


# ── MCP tokens (/api/auth/mcp) ───────────────────────────────────────────────

Access = Literal["read", "write"]  # core.mcp_catalog.Access
Label = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)
]


class McpTokenCreate(BaseModel):
    label: Label
    # App → "read" or "write" (write includes read); apps left out get nothing.
    scopes: Annotated[dict[App, Access], Field(min_length=1)]


class McpTokenOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    label: str
    scopes: dict[App, Access]
    created_at: datetime
    expires_at: datetime
    last_used_at: datetime | None


class McpTokenCreated(McpTokenOut):
    # The only time the token is ever sent: the database keeps its hash.
    token: str


class McpToolOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    name: str
    app: App
    access: Access
    description: str
