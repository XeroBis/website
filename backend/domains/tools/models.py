"""Tables in the `tools` schema (see data-model.md)."""

from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    SmallInteger,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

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
