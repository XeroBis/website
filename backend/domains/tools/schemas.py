from datetime import datetime
from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
)

# `#rrggbb`, stored lowercase.
Hex = Annotated[
    str,
    StringConstraints(strip_whitespace=True, pattern=r"^#[0-9a-fA-F]{6}$"),
    AfterValidator(str.lower),
]
PaintName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)
]
RecipeName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
]


class PaintIn(BaseModel):
    name: PaintName
    color: Hex
    in_search: bool = True


class PaintUpdate(BaseModel):
    """Partial update: only the fields sent are changed."""

    name: PaintName | None = None
    color: Hex | None = None
    in_search: bool | None = None


class PaintOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    color: str
    in_search: bool


class RecipeDrop(BaseModel):
    name: PaintName
    color: Hex
    drops: int = Field(ge=1, le=5)


class RecipeIn(BaseModel):
    name: RecipeName
    target: Hex
    result: Hex
    distance: float = Field(ge=0)
    drops: list[RecipeDrop] = Field(min_length=1, max_length=6)

    @field_validator("drops")
    @classmethod
    def _unique_names(cls, drops: list[RecipeDrop]) -> list[RecipeDrop]:
        names = [d.name.lower() for d in drops]
        if len(set(names)) != len(names):
            raise ValueError("Each paint can appear only once")
        return drops


class RecipeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    target: str
    result: str
    distance: float
    drops: list[RecipeDrop]
    created_at: datetime


# ── Transfer ─────────────────────────────────────────────────────────────────


class SnippetIn(BaseModel):
    text: str = Field(min_length=1, max_length=20_000)

    @field_validator("text")
    @classmethod
    def _not_blank(cls, text: str) -> str:
        if not text.strip():
            raise ValueError("The text is empty")
        return text


class TransferFileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    kind: Literal["file"] = "file"
    id: int
    name: str
    size: int
    content_type: str
    created_at: datetime


class TransferSnippetOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    kind: Literal["snippet"] = "snippet"
    id: int
    text: str
    created_at: datetime


class TransferList(BaseModel):
    """Files and texts together, newest first; `used` and `quota` in bytes."""

    items: list[TransferFileOut | TransferSnippetOut]
    used: int
    quota: int
