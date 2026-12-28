"""tools: room planner's rooms, layouts and custom furniture

Revision ID: 0025
Revises: 0024
Create Date: 2026-12-28 16:14:30.164184

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0025"
down_revision: str | None = "0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "furniture",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("boxes", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["core.users.id"],
            name=op.f("fk_furniture_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_furniture")),
        schema="tools",
    )
    op.create_index(
        op.f("ix_tools_furniture_user_id"),
        "furniture",
        ["user_id"],
        unique=False,
        schema="tools",
    )
    op.create_table(
        "rooms",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("height", sa.Double(), nullable=False),
        sa.Column("rects", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "height >= 50 AND height <= 1000", name=op.f("ck_rooms_height")
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["core.users.id"],
            name=op.f("fk_rooms_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rooms")),
        schema="tools",
    )
    op.create_index(
        op.f("ix_tools_rooms_user_id"),
        "rooms",
        ["user_id"],
        unique=False,
        schema="tools",
    )
    op.create_table(
        "room_layouts",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("room_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("items", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["room_id"],
            ["tools.rooms.id"],
            name=op.f("fk_room_layouts_room_id_rooms"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_room_layouts")),
        schema="tools",
    )
    op.create_index(
        op.f("ix_tools_room_layouts_room_id"),
        "room_layouts",
        ["room_id"],
        unique=False,
        schema="tools",
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_tools_room_layouts_room_id"), table_name="room_layouts", schema="tools"
    )
    op.drop_table("room_layouts", schema="tools")
    op.drop_index(op.f("ix_tools_rooms_user_id"), table_name="rooms", schema="tools")
    op.drop_table("rooms", schema="tools")
    op.drop_index(
        op.f("ix_tools_furniture_user_id"), table_name="furniture", schema="tools"
    )
    op.drop_table("furniture", schema="tools")
