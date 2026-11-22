"""tools: paint mixer's paints and recipes

Revision ID: 0018
Revises: 0017
Create Date: 2026-11-22 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0018"
down_revision: str | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE SCHEMA IF NOT EXISTS tools")
    op.create_table(
        "paints",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("color", sa.Text(), nullable=False),
        sa.Column("in_search", sa.Boolean(), server_default="true", nullable=False),
        sa.Column("position", sa.SmallInteger(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("color ~ '^#[0-9a-f]{6}$'", name=op.f("ck_paints_color")),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["core.users.id"],
            name=op.f("fk_paints_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_paints")),
        schema="tools",
    )
    op.create_index(
        op.f("ix_tools_paints_user_id"),
        "paints",
        ["user_id"],
        unique=False,
        schema="tools",
    )
    op.create_index(
        "uq_paints_user_id_name",
        "paints",
        ["user_id", sa.text("lower(name)")],
        unique=True,
        schema="tools",
    )
    op.create_table(
        "paint_recipes",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("target", sa.Text(), nullable=False),
        sa.Column("result", sa.Text(), nullable=False),
        sa.Column("distance", sa.Float(), nullable=False),
        sa.Column("drops", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "target ~ '^#[0-9a-f]{6}$'", name=op.f("ck_paint_recipes_target")
        ),
        sa.CheckConstraint(
            "result ~ '^#[0-9a-f]{6}$'", name=op.f("ck_paint_recipes_result")
        ),
        sa.CheckConstraint("distance >= 0", name=op.f("ck_paint_recipes_distance")),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["core.users.id"],
            name=op.f("fk_paint_recipes_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_paint_recipes")),
        schema="tools",
    )
    op.create_index(
        op.f("ix_tools_paint_recipes_user_id"),
        "paint_recipes",
        ["user_id"],
        unique=False,
        schema="tools",
    )


def downgrade() -> None:
    op.drop_table("paint_recipes", schema="tools")
    op.drop_table("paints", schema="tools")
    op.execute("DROP SCHEMA IF EXISTS tools")
