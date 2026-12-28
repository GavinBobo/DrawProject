"""pages (工作表标签)

Revision ID: 9b02c5d1f7aa
Revises: 7c1d2e3f4a5b
Create Date: 2026-12-26 18:20:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "9b02c5d1f7aa"
down_revision: str | None = "7c1d2e3f4a5b"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "pages",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("project_id", sa.UUID(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("title", sa.String(length=120), nullable=False),
        sa.Column("sort_key", sa.Integer(), nullable=False),
        sa.Column(
            "content", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default="{}"
        ),
        sa.Column("created_by", sa.UUID(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("kind IN ('board','doc','sheet')", name="ck_page_kind"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_pages_project_id", "pages", ["project_id"])
    op.create_index("ix_pages_project_sort", "pages", ["project_id", "sort_key"])

    # 存量项目补一个看板页，保证标签栏第一页永远存在
    op.execute(
        """
        INSERT INTO pages (id, project_id, kind, title, sort_key, content, created_by, created_at, updated_at)
        SELECT gen_random_uuid(), p.id, 'board', '看板', 0, '{}'::jsonb, p.owner_id, now(), now()
        FROM projects p
        WHERE NOT EXISTS (
            SELECT 1 FROM pages pg WHERE pg.project_id = p.id AND pg.kind = 'board'
        )
        """
    )


def downgrade() -> None:
    op.drop_index("ix_pages_project_sort", table_name="pages")
    op.drop_index("ix_pages_project_id", table_name="pages")
    op.drop_table("pages")
