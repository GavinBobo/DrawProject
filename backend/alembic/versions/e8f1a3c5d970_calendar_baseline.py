"""project calendar + baselines

Revision ID: e8f1a3c5d970
Revises: c4d7e19a2b60
Create Date: 2026-12-26 19:45:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "e8f1a3c5d970"
down_revision: str | None = "c4d7e19a2b60"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "projects",
        sa.Column(
            "calendar",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default='{"workdays": [1, 2, 3, 4, 5], "holidays": []}',
        ),
    )

    op.create_table(
        "baselines",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("project_id", sa.UUID(), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("created_by", sa.UUID(), nullable=True),
        sa.Column(
            "items", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default="[]"
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_baselines_project_id", "baselines", ["project_id"])
    op.create_index("ix_baselines_created_at", "baselines", ["created_at"])


def downgrade() -> None:
    op.drop_table("baselines")
    op.drop_column("projects", "calendar")
