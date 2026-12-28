from uuid import UUID

from fastapi import Depends, Header, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import decode_token
from app.db import get_session
from app.errors import forbidden, not_found
from app.models import Project, ProjectMember, User

ROLE_LEVEL = {"viewer": 1, "editor": 2, "owner": 3}


async def base_version(
    x_pfb_base_version: int | None = Header(default=None, alias="X-PFB-Base-Version"),
) -> int | None:
    """客户端读到的项目图版本；没带就跳过冲突校验（老客户端仍可用）。"""
    return x_pfb_base_version


def ensure_version(project, base: int | None) -> None:
    """写操作前比对版本：别人已经改过就报 409，别让后写者静默覆盖。"""
    if base is None:
        return
    if base != project.graph_version:
        from app.errors import conflict

        raise conflict(
            "CONFLICT", "项目已被其他人修改，请刷新后重试", {"graph_version": project.graph_version}
        )


def _bearer(request: Request) -> str | None:
    header = request.headers.get("authorization") or ""
    if header.lower().startswith("bearer "):
        return header[7:].strip()
    return None


async def get_current_user(
    request: Request, session: AsyncSession = Depends(get_session)
) -> User:
    token = _bearer(request)
    if not token:
        from app.errors import AppError

        raise AppError("UNAUTHORIZED", "未登录或令牌缺失", 401)
    user_id = decode_token(token)
    if not user_id:
        from app.errors import AppError

        raise AppError("UNAUTHORIZED", "登录已过期，请重新登录", 401)
    user = await session.get(User, UUID(user_id))
    if not user:
        from app.errors import AppError

        raise AppError("UNAUTHORIZED", "用户不存在", 401)
    return user


async def get_role(session: AsyncSession, project_id: UUID, user: User) -> str | None:
    member = (
        await session.execute(
            select(ProjectMember).where(
                ProjectMember.project_id == project_id, ProjectMember.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    return member.role if member else None


async def require_project(
    session: AsyncSession,
    project_id: UUID,
    user: User,
    min_role: str = "viewer",
    allow_archived: bool = False,
) -> tuple[Project, str]:
    project = await session.get(Project, project_id)
    if not project or project.deleted_at is not None:
        raise not_found("项目不存在")
    role = await get_role(session, project_id, user)
    if role is None:
        raise forbidden("你不是该项目成员")
    if ROLE_LEVEL[role] < ROLE_LEVEL[min_role]:
        raise forbidden("当前角色权限不足")
    if project.archived_at is not None and min_role != "viewer" and not allow_archived:
        from app.errors import AppError

        raise AppError("PROJECT_ARCHIVED", "项目已归档，仅可查看", 409)
    return project, role
