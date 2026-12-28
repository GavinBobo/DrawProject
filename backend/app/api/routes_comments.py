"""评论、@提及、站内通知、我的工作台。"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_project
from app.core.config import settings
from app.db import get_session
from app.errors import forbidden, invalid, not_found
from app.models import Comment, Node, Notification, Page, Project, ProjectMember, User
from app.schemas import (
    CommentIn,
    CommentOut,
    NotificationOut,
    NotificationRead,
    WorkbenchOut,
    WorkbenchTask,
)
from app.services import mailer

router = APIRouter(tags=["comments"])


def _excerpt(text: str, limit: int = 120) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= limit else flat[: limit - 1] + "…"


async def _members(session: AsyncSession, project_id: UUID) -> dict[UUID, User]:
    rows = (
        await session.execute(
            select(User)
            .join(ProjectMember, ProjectMember.user_id == User.id)
            .where(ProjectMember.project_id == project_id)
        )
    ).scalars().all()
    return {user.id: user for user in rows}


async def _comment_out(session: AsyncSession, comment: Comment) -> CommentOut:
    members = await _members(session, comment.project_id)
    author = members.get(comment.author_id) if comment.author_id else None
    mention_ids = [UUID(value) for value in (comment.mentions or [])]
    return CommentOut(
        id=comment.id,
        entity_type=comment.entity_type,  # type: ignore[arg-type]
        entity_id=comment.entity_id,
        author_id=comment.author_id,
        author_name=author.display_name if author else "已退出成员",
        body=comment.body,
        mentions=mention_ids,
        mention_names=[members[i].display_name for i in mention_ids if i in members],
        created_at=comment.created_at,
    )


def _target(project_id: UUID, entity_type: str, entity_id: UUID) -> str:
    key = "node" if entity_type == "node" else "page"
    return f"{settings.web_base_url}/?project={project_id}&{key}={entity_id}"


async def _create_comment(
    session: AsyncSession,
    project: Project,
    user: User,
    entity_type: str,
    entity_id: UUID,
    payload: CommentIn,
    target_label: str,
    background: BackgroundTasks,
) -> CommentOut:
    members = await _members(session, project.id)
    mention_ids: list[UUID] = []
    for mention_id in payload.mention_user_ids:
        if mention_id not in members:
            raise invalid("被 @ 的成员不在该项目里")
        if mention_id != user.id and mention_id not in mention_ids:
            mention_ids.append(mention_id)

    comment = Comment(
        project_id=project.id,
        entity_type=entity_type,
        entity_id=entity_id,
        author_id=user.id,
        body=payload.body.strip(),
        mentions=[str(value) for value in mention_ids],
    )
    session.add(comment)
    await session.flush()

    link = _target(project.id, entity_type, entity_id)
    excerpt = _excerpt(comment.body)
    notified: set[UUID] = set()
    mails: list[tuple[str, str, str]] = []

    for mention_id in mention_ids:
        notified.add(mention_id)
        session.add(
            Notification(
                user_id=mention_id,
                project_id=project.id,
                kind="mention",
                title=f"{user.display_name} 在「{target_label}」里提到了你",
                body=excerpt,
                link=link,
                entity_type=entity_type,
                entity_id=entity_id,
            )
        )
        subject, text = mailer.render_mention_mail(
            project_name=project.name,
            actor_name=user.display_name,
            target_label=target_label,
            excerpt=excerpt,
            link=link,
        )
        if mention_id in members:
            mails.append((members[mention_id].email, subject, text))

    # 任务负责人：没被 @ 也推一条普通评论通知
    if entity_type == "node":
        node = await session.get(Node, entity_id)
        if node and node.assignee_id and node.assignee_id not in notified and node.assignee_id != user.id:
            notified.add(node.assignee_id)
            session.add(
                Notification(
                    user_id=node.assignee_id,
                    project_id=project.id,
                    kind="comment",
                    title=f"{user.display_name} 评论了你负责的「{target_label}」",
                    body=excerpt,
                    link=link,
                    entity_type=entity_type,
                    entity_id=entity_id,
                )
            )
            if node.assignee_id in members:
                subject, text = mailer.render_comment_mail(
                    project_name=project.name,
                    actor_name=user.display_name,
                    target_label=target_label,
                    excerpt=excerpt,
                    link=link,
                )
                mails.append((members[node.assignee_id].email, subject, text))

    await session.commit()
    await session.refresh(comment)
    for to, subject, text in mails:
        background.add_task(mailer.send_mail, to, subject, text)
    return await _comment_out(session, comment)


@router.get("/nodes/{node_id}/comments", response_model=list[CommentOut])
async def list_node_comments(
    node_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[CommentOut]:
    node = await session.get(Node, node_id)
    if node is None or node.deleted_at is not None:
        raise not_found("节点不存在")
    await require_project(session, node.project_id, user, "viewer")
    rows = (
        await session.execute(
            select(Comment)
            .where(
                Comment.entity_type == "node",
                Comment.entity_id == node_id,
                Comment.deleted_at.is_(None),
            )
            .order_by(Comment.created_at.asc())
        )
    ).scalars().all()
    return [await _comment_out(session, row) for row in rows]


@router.post("/nodes/{node_id}/comments", response_model=CommentOut, status_code=201)
async def create_node_comment(
    node_id: UUID,
    payload: CommentIn,
    background: BackgroundTasks,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> CommentOut:
    node = await session.get(Node, node_id)
    if node is None or node.deleted_at is not None:
        raise not_found("节点不存在")
    project, _ = await require_project(session, node.project_id, user, "editor")
    return await _create_comment(
        session, project, user, "node", node_id, payload, node.title, background
    )


@router.get("/pages/{page_id}/comments", response_model=list[CommentOut])
async def list_page_comments(
    page_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[CommentOut]:
    page = await session.get(Page, page_id)
    if page is None:
        raise not_found("页面不存在")
    await require_project(session, page.project_id, user, "viewer")
    rows = (
        await session.execute(
            select(Comment)
            .where(
                Comment.entity_type == "page",
                Comment.entity_id == page_id,
                Comment.deleted_at.is_(None),
            )
            .order_by(Comment.created_at.asc())
        )
    ).scalars().all()
    return [await _comment_out(session, row) for row in rows]


@router.post("/pages/{page_id}/comments", response_model=CommentOut, status_code=201)
async def create_page_comment(
    page_id: UUID,
    payload: CommentIn,
    background: BackgroundTasks,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> CommentOut:
    page = await session.get(Page, page_id)
    if page is None:
        raise not_found("页面不存在")
    project, _ = await require_project(session, page.project_id, user, "editor")
    return await _create_comment(
        session, project, user, "page", page_id, payload, page.title, background
    )


@router.delete("/comments/{comment_id}", status_code=204)
async def delete_comment(
    comment_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> None:
    comment = await session.get(Comment, comment_id)
    if comment is None or comment.deleted_at is not None:
        raise not_found("评论不存在")
    _, role = await require_project(session, comment.project_id, user, "viewer")
    if comment.author_id != user.id and role != "owner":
        raise forbidden("只有作者或项目负责人可以删除这条评论")
    comment.deleted_at = datetime.now(UTC)
    await session.commit()


@router.get("/notifications", response_model=list[NotificationOut])
async def list_notifications(
    unread_only: bool = Query(default=False),
    limit: int = Query(default=30, ge=1, le=100),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[NotificationOut]:
    query = select(Notification).where(Notification.user_id == user.id)
    if unread_only:
        query = query.where(Notification.read_at.is_(None))
    rows = (
        await session.execute(query.order_by(Notification.created_at.desc()).limit(limit))
    ).scalars().all()
    return [NotificationOut.model_validate(row) for row in rows]


@router.post("/notifications/read", status_code=204)
async def read_notifications(
    payload: NotificationRead,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> None:
    query = select(Notification).where(
        Notification.user_id == user.id, Notification.read_at.is_(None)
    )
    if not payload.all:
        if not payload.ids:
            return
        query = query.where(Notification.id.in_(payload.ids))
    rows = (await session.execute(query)).scalars().all()
    now = datetime.now(UTC)
    for row in rows:
        row.read_at = now
    await session.commit()


@router.get("/me/workbench", response_model=WorkbenchOut)
async def my_workbench(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> WorkbenchOut:
    """跨项目汇总「分给我的任务」，按紧急程度排序。"""
    rows = (
        await session.execute(
            select(Node, Project)
            .join(Project, Project.id == Node.project_id)
            .join(
                ProjectMember,
                (ProjectMember.project_id == Project.id) & (ProjectMember.user_id == user.id),
            )
            .where(
                Node.assignee_id == user.id,
                Node.node_type == "task",
                Node.deleted_at.is_(None),
                Project.deleted_at.is_(None),
            )
        )
    ).all()

    project_ids = {project.id for _, project in rows}
    lane_by_project: dict[UUID, dict[UUID, Node]] = {}
    if project_ids:
        nodes = (
            await session.execute(
                select(Node).where(Node.project_id.in_(project_ids), Node.deleted_at.is_(None))
            )
        ).scalars().all()
        by_id = {node.id: node for node in nodes}
        for node in nodes:
            if node.node_type != "lane":
                continue
            lane_by_project.setdefault(node.project_id, {})[node.id] = node
        parent_of = {node.id: node.parent_id for node in nodes}
    else:
        by_id = {}
        parent_of = {}

    today = date.today()
    soon = today + timedelta(days=3)
    items: list[WorkbenchTask] = []
    for node, project in rows:
        cursor = node.parent_id
        lane_title = ""
        guard = 0
        while cursor and guard < 8:
            parent = by_id.get(cursor)
            if parent is None:
                break
            if parent.node_type == "lane":
                lane_title = parent.title
                break
            cursor = parent_of.get(parent.id)
            guard += 1
        overdue = bool(node.end_date and node.end_date < today and node.status != "done")
        due_soon = bool(node.end_date and today <= node.end_date <= soon and node.status != "done")
        items.append(
            WorkbenchTask(
                id=node.id,
                project_id=project.id,
                project_name=project.name,
                title=node.title,
                status=node.status,  # type: ignore[arg-type]
                start_date=node.start_date,
                end_date=node.end_date,
                lane_title=lane_title,
                overdue=overdue,
                due_soon=due_soon,
            )
        )

    def sort_key(item: WorkbenchTask) -> tuple[int, date, str]:
        if item.overdue:
            bucket = 0
        elif item.due_soon:
            bucket = 1
        elif item.end_date:
            bucket = 2
        else:
            bucket = 3
        return (bucket, item.end_date or date.max, item.title)

    items.sort(key=sort_key)
    return WorkbenchOut(
        items=items,
        overdue=sum(1 for item in items if item.overdue),
        due_soon=sum(1 for item in items if item.due_soon),
        unscheduled=sum(1 for item in items if item.end_date is None),
    )
