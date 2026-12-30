"""Tables in the `tools` schema (see data-model.md)."""

import uuid
from datetime import datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    SmallInteger,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from core.database import Base

HEX = "~ '^#[0-9a-f]{6}$'"


class Paint(Base):
    """A base paint the mixer combines."""

    __tablename__ = "paints"
    __table_args__ = (
        CheckConstraint(f"color {HEX}", name="color"),
        Index(
            "uq_paints_user_id_name", "user_id", func.lower(text("name")), unique=True
        ),
        {"schema": "tools"},
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("core.users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(Text)
    color: Mapped[str] = mapped_column(Text)
    in_search: Mapped[bool] = mapped_column(default=True, server_default="true")
    position: Mapped[int] = mapped_column(SmallInteger)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class PaintRecipe(Base):
    """A saved mix; `drops` copies each paint's name and colour."""

    __tablename__ = "paint_recipes"
    __table_args__ = (
        CheckConstraint(f"target {HEX}", name="target"),
        CheckConstraint(f"result {HEX}", name="result"),
        CheckConstraint("distance >= 0", name="distance"),
        {"schema": "tools"},
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("core.users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(Text)
    target: Mapped[str] = mapped_column(Text)
    result: Mapped[str] = mapped_column(Text)
    distance: Mapped[float]
    drops: Mapped[list[dict]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class TransferFile(Base):
    """A file sent to the user's own devices; its bytes are on disk under
    TOOLS_DATA_DIR at `transfer/<user_id>/<storage_key>`."""

    __tablename__ = "transfer_files"
    __table_args__ = (
        CheckConstraint("size > 0 AND size <= 524288000", name="size"),
        {"schema": "tools"},
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("core.users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(Text)
    size: Mapped[int] = mapped_column(BigInteger)
    content_type: Mapped[str] = mapped_column(Text)
    storage_key: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), unique=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class TransferSnippet(Base):
    """A text or link sent to the user's own devices."""

    __tablename__ = "transfer_snippets"
    __table_args__ = ({"schema": "tools"},)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("core.users.id", ondelete="CASCADE"), index=True
    )
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


# ── Room planner ─────────────────────────────────────────────────────────────
# Lengths are in cm. The shapes (`rects`, `openings`, `items`, `boxes`) are JSONB
# documents the page saves whole; their schema is in schemas.py (data-model.md).


class Room(Base):
    """A room: its floor is the union of `rects`, under one ceiling `height`,
    with doors and windows (`openings`) in the walls around it."""

    __tablename__ = "rooms"
    __table_args__ = (
        CheckConstraint("height >= 50 AND height <= 1000", name="height"),
        {"schema": "tools"},
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("core.users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(Text)
    height: Mapped[float]
    rects: Mapped[list[dict]] = mapped_column(JSONB)
    openings: Mapped[list[dict]] = mapped_column(
        JSONB, server_default=text("'[]'::jsonb")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    layouts: Mapped[list[RoomLayout]] = relationship(
        back_populates="room",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="RoomLayout.id",
    )


class RoomLayout(Base):
    """One named arrangement of furniture in a room."""

    __tablename__ = "room_layouts"
    __table_args__ = ({"schema": "tools"},)

    id: Mapped[int] = mapped_column(primary_key=True)
    room_id: Mapped[int] = mapped_column(
        ForeignKey("tools.rooms.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(Text)
    items: Mapped[list[dict]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    room: Mapped[Room] = relationship(back_populates="layouts")


class Furniture(Base):
    """A custom piece of furniture in the user's catalogue, built from boxes."""

    __tablename__ = "furniture"
    __table_args__ = ({"schema": "tools"},)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("core.users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(Text)
    boxes: Mapped[list[dict]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
