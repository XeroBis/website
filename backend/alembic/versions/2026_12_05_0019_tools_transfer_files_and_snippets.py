"""tools transfer files and snippets

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-05 11:08:12.277858

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0019"
down_revision: str | None = "0018"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "transfer_files",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("size", sa.BigInteger(), nullable=False),
        sa.Column("content_type", sa.Text(), nullable=False),
        sa.Column("storage_key", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "size > 0 AND size <= 524288000", name=op.f("ck_transfer_files_size")
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["core.users.id"],
            name=op.f("fk_transfer_files_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_transfer_files")),
        sa.UniqueConstraint("storage_key", name=op.f("uq_transfer_files_storage_key")),
        schema="tools",
    )
    op.create_index(
        op.f("ix_tools_transfer_files_user_id"),
        "transfer_files",
        ["user_id"],
        unique=False,
        schema="tools",
    )
    op.create_table(
        "transfer_snippets",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["core.users.id"],
            name=op.f("fk_transfer_snippets_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_transfer_snippets")),
        schema="tools",
    )
    op.create_index(
        op.f("ix_tools_transfer_snippets_user_id"),
        "transfer_snippets",
        ["user_id"],
        unique=False,
        schema="tools",
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_tools_transfer_snippets_user_id"),
        table_name="transfer_snippets",
        schema="tools",
    )
    op.drop_table("transfer_snippets", schema="tools")
    op.drop_index(
        op.f("ix_tools_transfer_files_user_id"),
        table_name="transfer_files",
        schema="tools",
    )
    op.drop_table("transfer_files", schema="tools")
