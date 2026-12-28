"""工作表（标签页）：看板 / 在线文档 / 在线表格。"""

from __future__ import annotations

import json
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_project
from app.db import get_session
from app.errors import forbidden, invalid, not_found
from app.models import Page, Project, User
from app.schemas import PageCreate, PageMeta, PageOut, PageReorder, PageUpdate

router = APIRouter(tags=["pages"])

BOARD_KIND = "board"
MAX_CONTENT_BYTES = 4 * 1024 * 1024


async def ensure_board_page(session: AsyncSession, project: Project) -> Page:
    """每个项目至少有一个看板页，且固定排在第一位。"""
    existing = (
        await session.execute(
            select(Page).where(Page.project_id == project.id, Page.kind == BOARD_KIND)
        )
    ).scalars().first()
    if existing is not None:
        return existing
    page = Page(
        project_id=project.id,
        kind=BOARD_KIND,
        title="看板",
        sort_key=0,
        content={},
        created_by=project.owner_id,
    )
    session.add(page)
    await session.flush()
    return page


async def _get_page(session: AsyncSession, page_id: UUID) -> Page:
    page = await session.get(Page, page_id)
    if page is None:
        raise not_found("页面不存在")
    return page


def _guard_content(content: dict) -> dict:
    if len(json.dumps(content, ensure_ascii=False)) > MAX_CONTENT_BYTES:
        raise invalid("页面内容过大（上限 4MB）")
    return content


@router.get("/projects/{project_id}/pages", response_model=list[PageMeta])
async def list_pages(
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[PageMeta]:
    project, _ = await require_project(session, project_id, user, "viewer")
    await ensure_board_page(session, project)
    await session.commit()
    rows = (
        await session.execute(
            select(Page)
            .where(Page.project_id == project_id)
            .order_by(Page.sort_key.asc(), Page.created_at.asc())
        )
    ).scalars().all()
    return [PageMeta.model_validate(row) for row in rows]


@router.post("/projects/{project_id}/pages", response_model=PageOut, status_code=201)
async def create_page(
    project_id: UUID,
    payload: PageCreate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> PageOut:
    project, _ = await require_project(session, project_id, user, "editor")
    if payload.kind == BOARD_KIND:
        raise invalid("看板页由项目自动创建，不可重复添加")
    await ensure_board_page(session, project)
    largest = (
        await session.execute(
            select(func.max(Page.sort_key)).where(Page.project_id == project_id)
        )
    ).scalar()
    page = Page(
        project_id=project_id,
        kind=payload.kind,
        title=payload.title.strip(),
        sort_key=(largest or 0) + 1024,
        content={},
        created_by=user.id,
    )
    session.add(page)
    await session.commit()
    await session.refresh(page)
    return PageOut.model_validate(page)


@router.get("/pages/{page_id}", response_model=PageOut)
async def get_page(
    page_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> PageOut:
    page = await _get_page(session, page_id)
    await require_project(session, page.project_id, user, "viewer")
    return PageOut.model_validate(page)


@router.patch("/pages/{page_id}", response_model=PageOut)
async def update_page(
    page_id: UUID,
    payload: PageUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> PageOut:
    page = await _get_page(session, page_id)
    await require_project(session, page.project_id, user, "editor")
    if payload.title is not None:
        if page.kind == BOARD_KIND:
            raise forbidden("看板页标题不可修改")
        page.title = payload.title.strip()
    if payload.content is not None:
        page.content = _guard_content(payload.content)
    if payload.sort_key is not None:
        page.sort_key = payload.sort_key
    await session.commit()
    await session.refresh(page)
    return PageOut.model_validate(page)


@router.post("/projects/{project_id}/pages/reorder", response_model=list[PageMeta])
async def reorder_pages(
    project_id: UUID,
    payload: PageReorder,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[PageMeta]:
    await require_project(session, project_id, user, "editor")
    rows = (
        await session.execute(select(Page).where(Page.project_id == project_id))
    ).scalars().all()
    by_id = {row.id: row for row in rows}
    if any(pid not in by_id for pid in payload.page_ids):
        raise invalid("存在不属于该项目的页面")
    board = next((row for row in rows if row.kind == BOARD_KIND), None)
    ordered = [pid for pid in payload.page_ids if by_id[pid].kind != BOARD_KIND]
    step = 1024
    cursor = step
    for pid in ordered:
        by_id[pid].sort_key = cursor
        cursor += step
    if board is not None:
        board.sort_key = 0
    await session.commit()
    ordered_rows = (
        await session.execute(
            select(Page)
            .where(Page.project_id == project_id)
            .order_by(Page.sort_key.asc(), Page.created_at.asc())
        )
    ).scalars().all()
    return [PageMeta.model_validate(row) for row in ordered_rows]


@router.delete("/pages/{page_id}", status_code=204)
async def delete_page(
    page_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> None:
    page = await _get_page(session, page_id)
    await require_project(session, page.project_id, user, "editor")
    if page.kind == BOARD_KIND:
        raise forbidden("看板页不可删除")
    await session.delete(page)
    await session.commit()
