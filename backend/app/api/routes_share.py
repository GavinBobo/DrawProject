import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_project
from app.db import get_session
from app.errors import AppError, not_found
from app.models import Page, Project, ShareLink, User
from app.schemas import (
    EdgeOut,
    PageMeta,
    PageOut,
    ShareLinkCreate,
    ShareLinkOut,
    SharedGraphOut,
    TimelineOut,
)
from app.services import graph as graph_service
from app.services.timeline import build_timeline
from datetime import date

router = APIRouter(tags=["share"])


def _out(link: ShareLink) -> ShareLinkOut:
    return ShareLinkOut(
        id=link.id,
        token=link.token,
        url_path=f"/share/{link.token}",
        expires_at=link.expires_at,
        revoked_at=link.revoked_at,
        created_at=link.created_at,
        last_used_at=link.last_used_at,
    )


@router.get("/projects/{project_id}/share-links", response_model=list[ShareLinkOut])
async def list_share_links(
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[ShareLinkOut]:
    await require_project(session, project_id, user, "editor")
    rows = (
        await session.execute(
            select(ShareLink)
            .where(ShareLink.project_id == project_id, ShareLink.revoked_at.is_(None))
            .order_by(ShareLink.created_at.desc())
        )
    ).scalars().all()
    return [_out(link) for link in rows]


@router.post("/projects/{project_id}/share-links", response_model=ShareLinkOut, status_code=201)
async def create_share_link(
    project_id: UUID,
    payload: ShareLinkCreate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> ShareLinkOut:
    await require_project(session, project_id, user, "editor")
    link = ShareLink(
        project_id=project_id,
        token=secrets.token_urlsafe(24),
        role="viewer",
        created_by=user.id,
        expires_at=(
            datetime.now(UTC) + timedelta(days=payload.expires_in_days)
            if payload.expires_in_days
            else None
        ),
    )
    session.add(link)
    await session.commit()
    await session.refresh(link)
    return _out(link)


@router.delete("/share-links/{link_id}", status_code=204)
async def revoke_share_link(
    link_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> None:
    link = await session.get(ShareLink, link_id)
    if not link or link.revoked_at is not None:
        raise not_found("分享链接不存在")
    await require_project(session, link.project_id, user, "editor")
    link.revoked_at = datetime.now(UTC)
    await session.commit()


async def _resolve(token: str, session: AsyncSession) -> tuple[ShareLink, Project]:
    link = (
        await session.execute(select(ShareLink).where(ShareLink.token == token))
    ).scalar_one_or_none()
    if not link or link.revoked_at is not None:
        raise not_found("分享链接无效或已失效")
    if link.expires_at is not None and link.expires_at < datetime.now(UTC):
        raise AppError("SHARE_EXPIRED", "分享链接已过期", 410)
    project = await session.get(Project, link.project_id)
    if not project or project.deleted_at is not None:
        raise not_found("项目不存在")
    link.last_used_at = datetime.now(UTC)
    await session.commit()
    return link, project


@router.get("/share/{token}/graph", response_model=SharedGraphOut)
async def shared_graph(token: str, session: AsyncSession = Depends(get_session)) -> SharedGraphOut:
    _, project = await _resolve(token, session)
    nodes = await graph_service.alive_nodes(session, project.id)
    edges = await graph_service.alive_edges(session, project.id)
    return SharedGraphOut(
        project=graph_service.project_out(project, "viewer"),
        graph_version=project.graph_version,
        nodes=[graph_service.to_node_out(n) for n in nodes],
        edges=[EdgeOut.model_validate(e) for e in edges],
        main_paths=await graph_service.load_main_paths(session, project.id),
        members=await graph_service.load_members(session, project.id),
    )


@router.get("/share/{token}/timeline", response_model=TimelineOut)
async def shared_timeline(
    token: str,
    granularity: str = Query(default="week", pattern="^(year|month|week|day)$"),
    session: AsyncSession = Depends(get_session),
) -> TimelineOut:
    _, project = await _resolve(token, session)
    nodes = await graph_service.alive_nodes(session, project.id)
    start = project.start_date or date.today()
    end = project.end_date or (start + timedelta(days=90))
    if granularity == "year":
        start = start.replace(month=1, day=1)
        end = end.replace(month=12, day=31)
    return build_timeline(nodes, granularity, start, end)


@router.get("/share/{token}/pages", response_model=list[PageMeta])
async def shared_pages(token: str, session: AsyncSession = Depends(get_session)) -> list[PageMeta]:
    """只读分享页也要能切标签页，所以这里给一份页面清单（不含正文）。"""
    _, project = await _resolve(token, session)
    rows = (
        await session.execute(
            select(Page)
            .where(Page.project_id == project.id)
            .order_by(Page.sort_key.asc(), Page.created_at.asc())
        )
    ).scalars().all()
    return [PageMeta.model_validate(row) for row in rows]


@router.get("/share/{token}/pages/{page_id}", response_model=PageOut)
async def shared_page(
    token: str, page_id: UUID, session: AsyncSession = Depends(get_session)
) -> PageOut:
    _, project = await _resolve(token, session)
    page = await session.get(Page, page_id)
    if page is None or page.project_id != project.id:
        raise not_found("页面不存在")
    return PageOut.model_validate(page)
