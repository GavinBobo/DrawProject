from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_project
from app.db import get_session
from app.errors import not_found, invalid, forbidden, AppError
from app.models import Activity, ProjectMember, User
from app.schemas import ActivityOut, MemberAdd, MemberOut, MemberUpdate
from app.services import graph as graph_service

router = APIRouter(tags=["members"])


@router.get("/projects/{project_id}/members", response_model=list[MemberOut])
async def list_members(
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[MemberOut]:
    await require_project(session, project_id, user)
    return await graph_service.load_members(session, project_id)


@router.post("/projects/{project_id}/members", response_model=list[MemberOut], status_code=201)
async def add_member(
    project_id: UUID,
    payload: MemberAdd,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[MemberOut]:
    await require_project(session, project_id, user, "owner")
    target = (
        await session.execute(select(User).where(User.email == payload.email.strip().lower()))
    ).scalar_one_or_none()
    if not target:
        raise not_found("该邮箱尚未注册，请先让对方注册账号")
    existing = (
        await session.execute(
            select(ProjectMember).where(
                ProjectMember.project_id == project_id, ProjectMember.user_id == target.id
            )
        )
    ).scalar_one_or_none()
    if existing:
        existing.role = payload.role
    else:
        session.add(ProjectMember(project_id=project_id, user_id=target.id, role=payload.role))
    await session.commit()
    return await graph_service.load_members(session, project_id)


@router.patch("/projects/{project_id}/members/{user_id}", response_model=list[MemberOut])
async def update_member(
    project_id: UUID,
    user_id: UUID,
    payload: MemberUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[MemberOut]:
    await require_project(session, project_id, user, "owner")
    member = (
        await session.execute(
            select(ProjectMember).where(
                ProjectMember.project_id == project_id, ProjectMember.user_id == user_id
            )
        )
    ).scalar_one_or_none()
    if not member:
        raise not_found("成员不存在")
    if member.role == "owner" and payload.role != "owner":
        owners = (
            await session.execute(
                select(ProjectMember).where(
                    ProjectMember.project_id == project_id, ProjectMember.role == "owner"
                )
            )
        ).scalars().all()
        if len(owners) <= 1:
            raise forbidden("至少需要保留一名 Owner")
    member.role = payload.role
    await session.commit()
    return await graph_service.load_members(session, project_id)


@router.delete("/projects/{project_id}/members/{user_id}", response_model=list[MemberOut])
async def remove_member(
    project_id: UUID,
    user_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[MemberOut]:
    await require_project(session, project_id, user, "owner")
    member = (
        await session.execute(
            select(ProjectMember).where(
                ProjectMember.project_id == project_id, ProjectMember.user_id == user_id
            )
        )
    ).scalar_one_or_none()
    if not member:
        raise not_found("成员不存在")
    if member.role == "owner":
        owners = (
            await session.execute(
                select(ProjectMember).where(
                    ProjectMember.project_id == project_id, ProjectMember.role == "owner"
                )
            )
        ).scalars().all()
        if len(owners) <= 1:
            raise AppError("LAST_OWNER", "至少需要保留一名 Owner", 409)
    await session.delete(member)
    await session.commit()
    return await graph_service.load_members(session, project_id)


@router.get("/projects/{project_id}/activities", response_model=list[ActivityOut])
async def list_activities(
    project_id: UUID,
    limit: int = Query(default=50, le=200),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[ActivityOut]:
    await require_project(session, project_id, user)
    rows = await session.execute(
        select(Activity, User)
        .outerjoin(User, User.id == Activity.actor_id)
        .where(Activity.project_id == project_id)
        .order_by(Activity.created_at.desc())
        .limit(limit)
    )
    out: list[ActivityOut] = []
    for activity, actor in rows.all():
        item = ActivityOut.model_validate(activity)
        item.actor_name = actor.display_name if actor else None
        out.append(item)
    return out
