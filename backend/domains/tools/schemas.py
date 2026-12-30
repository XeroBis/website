from datetime import datetime
from typing import Annotated, Literal, Self

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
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


# ── Room planner ─────────────────────────────────────────────────────────────
# Lengths in cm. Plan coordinates: x to the right, y "down" (depth), z = height.

Cm = Annotated[float, Field(ge=-10_000, le=10_000)]
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
]
MAX_RECTS = 50
MAX_OPENINGS = 50
MAX_BOXES = 50
MAX_ITEMS = 500


class Rect(BaseModel):
    """A rectangle of floor; the room is the union of its rectangles."""

    x: Cm
    y: Cm
    w: float = Field(ge=20, le=10_000)
    d: float = Field(ge=20, le=10_000)


class WallOpening(BaseModel):
    """What a door and a window share: their place on a wall, given by the wall's
    line on the plan. `vertical`: the wall is at x = `c` and the opening starts at
    y = `at`; otherwise at y = `c`, from x = `at`. `n` points out of the room.

    An opening may be on no wall: the room's shape changed, and the page flags it
    until it is moved or removed. So its width isn't checked against a wall here."""

    vertical: bool
    c: Cm
    n: Literal[-1, 1]
    at: Cm
    w: float = Field(ge=20, le=10_000)


class Door(WallOpening):
    kind: Literal["door"]
    opens: Literal["in", "out"] = "in"
    # As seen from inside the room, facing the door.
    hinge: Literal["left", "right"] = "left"


class Window(WallOpening):
    kind: Literal["window"]
    sill: float = Field(ge=0, le=1000)
    h: float = Field(ge=20, le=1000)


Opening = Annotated[Door | Window, Field(discriminator="kind")]
Openings = Annotated[list[Opening], Field(max_length=MAX_OPENINGS)]


class Box(BaseModel):
    """One box of a piece, placed from the piece's own corner (unrotated)."""

    x: float = Field(ge=0, le=10_000)
    y: float = Field(ge=0, le=10_000)
    z: float = Field(ge=0, le=10_000)
    w: float = Field(ge=1, le=10_000)
    d: float = Field(ge=1, le=10_000)
    h: float = Field(ge=1, le=10_000)
    color: Hex


class Item(BaseModel):
    """A piece placed in a layout. Its boxes are a copy: editing the catalogue
    piece it came from (`furniture_id`) doesn't change it."""

    id: int = Field(ge=1)
    name: Name
    x: Cm
    y: Cm
    z: float = Field(ge=0, le=10_000)
    rot: Literal[0, 90, 180, 270] = 0
    boxes: list[Box] = Field(min_length=1, max_length=MAX_BOXES)
    furniture_id: int | None = None


def _unique_ids(items: list[Item]) -> list[Item]:
    if len({i.id for i in items}) != len(items):
        raise ValueError("Each item needs its own id")
    return items


Items = Annotated[list[Item], Field(max_length=MAX_ITEMS), AfterValidator(_unique_ids)]


class LayoutIn(BaseModel):
    name: Name
    items: Items = []


class LayoutUpdate(BaseModel):
    """Partial update: only the fields sent are changed."""

    name: Name | None = None
    items: Items | None = None


class LayoutOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    items: list[Item]
    updated_at: datetime


WINDOW_TOO_HIGH = "A window can't go above the ceiling"


def windows_fit(openings: list[Opening], height: float) -> bool:
    """True when every window is under the ceiling (give or take a float rounding)."""
    return all(o.kind == "door" or o.sill + o.h <= height + 0.01 for o in openings)


class RoomIn(BaseModel):
    """A new room; without layouts it starts with an empty "Layout 1"."""

    name: Name
    height: float = Field(ge=50, le=1000)
    rects: list[Rect] = Field(min_length=1, max_length=MAX_RECTS)
    openings: Openings = []
    layouts: list[LayoutIn] = Field(default=[], max_length=20)

    @model_validator(mode="after")
    def _windows_under_the_ceiling(self) -> Self:
        if not windows_fit(self.openings, self.height):
            raise ValueError(WINDOW_TOO_HIGH)
        return self


class RoomUpdate(BaseModel):
    """Partial update: only the fields sent are changed."""

    name: Name | None = None
    height: float | None = Field(default=None, ge=50, le=1000)
    rects: list[Rect] | None = Field(default=None, min_length=1, max_length=MAX_RECTS)
    openings: Openings | None = None


class RoomOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    height: float
    rects: list[Rect]
    openings: list[Opening]
    updated_at: datetime


class LayoutName(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str


class RoomSummary(RoomOut):
    """A room in the list: its layouts' ids and names, without their items."""

    layouts: list[LayoutName]


class RoomDetail(RoomOut):
    layouts: list[LayoutOut]


class FurnitureIn(BaseModel):
    name: Name
    boxes: list[Box] = Field(min_length=1, max_length=MAX_BOXES)


class FurnitureImport(BaseModel):
    pieces: list[FurnitureIn] = Field(min_length=1)


class FurnitureUpdate(BaseModel):
    name: Name | None = None
    boxes: list[Box] | None = Field(default=None, min_length=1, max_length=MAX_BOXES)


class FurnitureOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    boxes: list[Box]
    updated_at: datetime
