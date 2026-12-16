"""core: MCP grant in user_apps, mcp_tokens table

Revision ID: 0023
Revises: 0022
Create Date: 2026-12-16 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0023"
down_revision: str | None = "0022"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD = "app IN ('portfolio', 'workout', 'cards', 'media', 'tools')"
NEW = "app IN ('portfolio', 'workout', 'cards', 'media', 'tools', 'mcp')"


def upgrade() -> None:
    op.drop_constraint(
        op.f("ck_user_apps_app"), "user_apps", schema="core", type_="check"
    )
    op.create_check_constraint(
        op.f("ck_user_apps_app"), "user_apps", NEW, schema="core"
    )
    op.create_table(
        "mcp_tokens",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("label", sa.Text(), nullable=False),
        sa.Column("token_hash", sa.Text(), nullable=False),
        sa.Column("scopes", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "char_length(label) BETWEEN 1 AND 50", name=op.f("ck_mcp_tokens_label")
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["core.users.id"],
            name=op.f("fk_mcp_tokens_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_mcp_tokens")),
        sa.UniqueConstraint("token_hash", name=op.f("uq_mcp_tokens_token_hash")),
        schema="core",
    )
    op.create_index(
        "ix_mcp_tokens_user_id", "mcp_tokens", ["user_id"], unique=False, schema="core"
    )


def downgrade() -> None:
    op.drop_index("ix_mcp_tokens_user_id", table_name="mcp_tokens", schema="core")
    op.drop_table("mcp_tokens", schema="core")
    op.execute("DELETE FROM core.user_apps WHERE app = 'mcp'")
    op.drop_constraint(
        op.f("ck_user_apps_app"), "user_apps", schema="core", type_="check"
    )
    op.create_check_constraint(
        op.f("ck_user_apps_app"), "user_apps", OLD, schema="core"
    )
