"""全局搜索：跨项目搜任务 / 列，以及页面标题和正文（文档内容、表格单元格值）。"""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import Text, cast, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db import get_session
from app.models import Node, Page, Project, ProjectMember, User
from app.schemas import SearchNodeHit, SearchOut, SearchPageHit

router = APIRouter(tags=["search"])


def _plain_text(content: Any, limit: int = 4000) -> str:
    """把页面 JSON 里的可读文字挑出来（文档段落、表格单元格值），别把结构字段也带出来。"""
    parts: list[str] = []
    size = 0

    def walk(node: Any, collect: bool = False) -> None:
        nonlocal size
        if size > limit:
            return
        if isinstance(node, str):
            if collect and node and len(node) < 400:
                parts.append(node)
                size += len(node)
            return
        if isinstance(node, dict):
            for key, value in node.items():
                walk(value, collect or key in ("text", "v", "name", "title", "f"))
            return
        if isinstance(node, list):
            for item in node:
                walk(item, collect)

    walk(content)
    return " ".join(" ".join(parts).split())


def _snippet(content: Any, query: str) -> str:
    """从页面正文里截一段带关键词的上下文，够看懂就行。"""
    text = _plain_text(content)
    index = text.lower().find(query.lower())
    if index < 0:
        return text[:60]
    start = max(index - 24, 0)
    return text[start : index + len(query) + 48].strip()


@router.get("/search", response_model=SearchOut)
async def global_search(
    q: str = Query(min_length=1, max_length=60),
    limit: int = Query(default=12, ge=1, le=30),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> SearchOut:
    text = q.strip()
    like = f"%{text}%"
    member_projects = select(ProjectMember.project_id).where(ProjectMember.user_id == user.id)

    node_rows = (
        await session.execute(
            select(Node, Project)
            .join(Project, Project.id == Node.project_id)
            .where(
                Node.project_id.in_(member_projects),
                Node.deleted_at.is_(None),
                Project.deleted_at.is_(None),
                Node.node_type != "milestone",
                or_(Node.title.ilike(like), Node.description.ilike(like)),
            )
            .order_by(Node.title.asc())
            .limit(limit)
        )
    ).all()

    page_rows = (
        await session.execute(
            select(Page, Project)
            .join(Project, Project.id == Page.project_id)
            .where(
                Page.project_id.in_(member_projects),
                Project.deleted_at.is_(None),
                or_(Page.title.ilike(like), cast(Page.content, Text).ilike(like)),
            )
            .order_by(Page.updated_at.desc())
            .limit(limit)
        )
    ).all()

    return SearchOut(
        query=text,
        nodes=[
            SearchNodeHit(
                id=node.id,
                project_id=project.id,
                project_name=project.name,
                title=node.title,
                node_type=node.node_type,  # type: ignore[arg-type]
                status=node.status,  # type: ignore[arg-type]
                start_date=node.start_date,
            )
            for node, project in node_rows
        ],
        pages=[
            SearchPageHit(
                id=page.id,
                project_id=project.id,
                project_name=project.name,
                kind=page.kind,  # type: ignore[arg-type]
                title=page.title,
                snippet=_snippet(page.content, text),
            )
            for page, project in page_rows
        ],
    )
