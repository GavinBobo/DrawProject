from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import UTC, datetime
from typing import Any, Iterable
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.errors import AppError, conflict, invalid, not_found
from app.models import (
    Activity,
    Edge,
    MainPath,
    MainPathNode,
    Node,
    Notification,
    Project,
    ProjectMember,
    User,
)
from app.schemas import (
    EdgeCreate,
    MainPathOut,
    NodeCreate,
    NodeOut,
    MemberOut,
    ProjectOut,
)

SNAPSHOT_FIELDS = (
    "title",
    "description",
    "parent_id",
    "meta",
    "start_date",
    "end_date",
    "status",
    "priority",
    "assignee_id",
    "color",
    "progress",
    "pos_x",
    "pos_y",
    "sort_key",
    "depth",
)


def _jsonable(value: Any) -> Any:
    if isinstance(value, (uuid.UUID,)):
        return str(value)
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return value


def snapshot(node: Node) -> dict[str, Any]:
    return {f: _jsonable(getattr(node, f)) for f in SNAPSHOT_FIELDS}


async def bump(project: Project) -> None:
    project.graph_version += 1
    project.updated_at = datetime.now(UTC)


async def log_activity(
    session: AsyncSession,
    project: Project,
    actor: User | None,
    action: str,
    entity_type: str,
    entity_id: UUID,
    summary: str,
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
) -> None:
    session.add(
        Activity(
            project_id=project.id,
            actor_id=actor.id if actor else None,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            summary=summary[:300],
            before=before,
            after=after,
        )
    )


async def alive_nodes(session: AsyncSession, project_id: UUID) -> list[Node]:
    rows = await session.execute(
        select(Node)
        .where(Node.project_id == project_id, Node.deleted_at.is_(None))
        .order_by(Node.depth, Node.sort_key, Node.created_at)
    )
    return list(rows.scalars().all())


async def alive_edges(session: AsyncSession, project_id: UUID) -> list[Edge]:
    rows = await session.execute(
        select(Edge).where(Edge.project_id == project_id, Edge.deleted_at.is_(None))
    )
    return list(rows.scalars().all())


async def load_main_paths(session: AsyncSession, project_id: UUID) -> list[MainPathOut]:
    paths = (
        await session.execute(
            select(MainPath).where(MainPath.project_id == project_id).order_by(MainPath.created_at)
        )
    ).scalars().all()
    if not paths:
        return []
    links = (
        await session.execute(
            select(MainPathNode)
            .where(MainPathNode.path_id.in_([p.id for p in paths]))
            .order_by(MainPathNode.seq)
        )
    ).scalars().all()
    by_path: dict[UUID, list[UUID]] = defaultdict(list)
    for link in links:
        by_path[link.path_id].append(link.node_id)
    return [
        MainPathOut(
            id=p.id, name=p.name, color=p.color, is_auto=p.is_auto, node_ids=by_path.get(p.id, [])
        )
        for p in paths
    ]


async def load_members(session: AsyncSession, project_id: UUID) -> list[MemberOut]:
    rows = await session.execute(
        select(ProjectMember, User)
        .join(User, User.id == ProjectMember.user_id)
        .where(ProjectMember.project_id == project_id)
        .order_by(ProjectMember.role, User.display_name)
    )
    return [
        MemberOut(
            user_id=user.id,
            email=user.email,
            display_name=user.display_name,
            avatar_color=user.avatar_color,
            role=member.role,
        )
        for member, user in rows.all()
    ]


def project_out(project: Project, role: str | None = None) -> ProjectOut:
    return ProjectOut(
        id=project.id,
        name=project.name,
        description=project.description,
        start_date=project.start_date,
        end_date=project.end_date,
        timezone=project.timezone,
        owner_id=project.owner_id,
        graph_version=project.graph_version,
        archived_at=project.archived_at,
        created_at=project.created_at,
        calendar=project.calendar or {},
        role=role,
    )


async def get_node(session: AsyncSession, node_id: UUID, project_id: UUID | None = None) -> Node:
    node = await session.get(Node, node_id)
    if not node or node.deleted_at is not None or (project_id and node.project_id != project_id):
        raise not_found("节点不存在")
    return node


async def siblings(
    session: AsyncSession, project_id: UUID, parent_id: UUID | None
) -> list[Node]:
    stmt = select(Node).where(Node.project_id == project_id, Node.deleted_at.is_(None))
    stmt = stmt.where(Node.parent_id.is_(None) if parent_id is None else Node.parent_id == parent_id)
    stmt = stmt.order_by(Node.sort_key, Node.created_at)
    return list((await session.execute(stmt)).scalars().all())


async def place_at(
    session: AsyncSession,
    project_id: UUID,
    parent_id: UUID | None,
    node_id: UUID,
    index: int | None,
) -> None:
    """Reindex the sibling list so that ``node_id`` lands at ``index``."""
    items = await siblings(session, project_id, parent_id)
    ids = [n.id for n in items if n.id != node_id]
    pos = len(ids) if index is None else max(0, min(int(index), len(ids)))
    ids.insert(pos, node_id)
    by_id = {n.id: n for n in items}
    for i, nid in enumerate(ids):
        node = by_id.get(nid)
        if node is not None:
            node.sort_key = (i + 1) * 1024


def _check_depth(depth: int) -> None:
    if depth > settings.max_depth:
        raise AppError(
            "DEPTH_LIMIT_EXCEEDED",
            f"超过最大层级 L{settings.max_depth}",
            422,
            {"max_depth": settings.max_depth},
        )


async def refresh_subtree(session: AsyncSession, root: Node) -> None:
    children = (
        await session.execute(
            select(Node).where(Node.parent_id == root.id, Node.deleted_at.is_(None))
        )
    ).scalars().all()
    for child in children:
        child.depth = root.depth + 1
        child.path = f"{root.path}{child.id}/"
        _check_depth(child.depth)
        await refresh_subtree(session, child)


async def create_node(
    session: AsyncSession,
    project: Project,
    actor: User | None,
    payload: NodeCreate,
    *,
    log: bool = True,
) -> Node:
    parent: Node | None = None
    if payload.parent_id is not None:
        parent = await get_node(session, payload.parent_id, project.id)

    if payload.node_type == "milestone":
        raise invalid("里程碑节点由系统创建，不能手工新增")

    if payload.node_type == "lane":
        depth = 1 if parent is None else parent.depth + 1
        if parent is not None and parent.node_type != "lane":
            raise invalid("列的父级必须是列")
    else:
        if parent is None:
            raise invalid("任务必须挂在列或任务下")
        if parent.node_type == "milestone":
            raise invalid("里程碑下不能直接挂任务，请先建列")
        depth = parent.depth + 1

    _check_depth(depth)

    node = Node(
        id=payload.id or uuid.uuid4(),
        project_id=project.id,
        parent_id=payload.parent_id,
        node_type=payload.node_type,
        title=payload.title.strip() or ("新列" if payload.node_type == "lane" else "新任务"),
        description=payload.description,
        depth=depth,
        sort_key=0,
        path="",
        start_date=payload.start_date,
        end_date=payload.end_date,
        status=payload.status or ("todo" if payload.node_type == "task" else None),
        priority=payload.priority,
        assignee_id=payload.assignee_id,
        color=payload.color,
        progress=payload.progress,
        pos_x=payload.pos_x,
        pos_y=payload.pos_y,
        meta=payload.meta or {},
    )
    node.path = f"{parent.path if parent else '/'}{node.id}/"
    if node.start_date and node.end_date and node.start_date > node.end_date:
        raise invalid("开始日期不能晚于结束日期")

    session.add(node)
    await session.flush()
    await place_at(session, project.id, payload.parent_id, node.id, payload.index)
    await bump(project)
    if log:
        await log_activity(
            session,
            project,
            actor,
            "create",
            "node",
            node.id,
            f"新建{'列' if node.node_type == 'lane' else '任务'}「{node.title}」",
            after=snapshot(node),
        )
    return node


async def update_node(
    session: AsyncSession,
    project: Project,
    actor: User | None,
    node: Node,
    patch: dict[str, Any],
    *,
    log: bool = True,
) -> Node:
    before = snapshot(node)
    allowed = set(NodeUpdateFields())
    for key, value in patch.items():
        if key in allowed:
            setattr(node, key, value)
    if node.start_date and node.end_date and node.start_date > node.end_date:
        raise invalid("开始日期不能晚于结束日期")
    node.version += 1
    await bump(project)
    if log:
        changed = [k for k in patch if k in allowed and before.get(k) != _jsonable(getattr(node, k))]
        if changed:
            await log_activity(
                session,
                project,
                actor,
                "update",
                "node",
                node.id,
                f"修改{('列' if node.node_type == 'lane' else '任务')}「{node.title}」的 {', '.join(changed)}",
                before={k: before.get(k) for k in changed},
                after={k: _jsonable(getattr(node, k)) for k in changed},
            )
            if "assignee_id" in changed and node.assignee_id and node.assignee_id != getattr(
                actor, "id", None
            ):
                await notify_assignment(session, project, actor, node)
    return node


async def notify_assignment(
    session: AsyncSession, project: Project, actor: User | None, node: Node
) -> None:
    """有人把任务指派给你时，发一条站内通知（邮件由调用方按需补发）。"""
    actor_name = actor.display_name if actor else "系统"
    session.add(
        Notification(
            user_id=node.assignee_id,
            project_id=project.id,
            kind="assign",
            title=f"{actor_name} 把「{node.title}」指派给了你",
            body=f"{project.name} · {node.start_date or '未排期'} ~ {node.end_date or '未排期'}",
            link=f"{settings.web_base_url}/?project={project.id}&node={node.id}",
            entity_type="node",
            entity_id=node.id,
        )
    )


def NodeUpdateFields() -> tuple[str, ...]:
    return (
        "title",
        "description",
        "start_date",
        "end_date",
        "status",
        "priority",
        "assignee_id",
        "color",
        "progress",
        "pos_x",
        "pos_y",
        "meta",
    )


async def move_node(
    session: AsyncSession,
    project: Project,
    actor: User | None,
    node: Node,
    parent_id: UUID | None,
    index: int | None,
    *,
    log: bool = True,
) -> Node:
    if node.node_type == "milestone":
        raise invalid("里程碑节点不能移动层级")
    parent: Node | None = None
    if parent_id is not None:
        parent = await get_node(session, parent_id, project.id)
        if parent_id == node.id:
            raise invalid("不能移动到自身之下")
        # node.path 形如 "/a/b/"，子孙的 path 一定以它开头；祖先的 path 则不会
        if parent.path.startswith(node.path):
            raise invalid("不能移动到自己的子孙节点之下")
        if node.node_type == "lane" and parent.node_type != "lane":
            raise invalid("列的父级必须是列")
        if node.node_type == "task" and parent.node_type == "milestone":
            raise invalid("任务不能直接挂在里程碑下")

    before = snapshot(node)
    node.parent_id = parent_id
    node.depth = 1 if (node.node_type == "lane" and parent is None) else (parent.depth + 1 if parent else 1)
    _check_depth(node.depth)
    node.path = f"{parent.path if parent else '/'}{node.id}/"
    _check_depth(node.depth)
    await refresh_subtree(session, node)
    await session.flush()
    await place_at(session, project.id, parent_id, node.id, index)
    node.version += 1
    await bump(project)
    if log:
        await log_activity(
            session,
            project,
            actor,
            "move",
            "node",
            node.id,
            f"移动「{node.title}」到层级 L{node.depth}",
            before=before,
            after=snapshot(node),
        )
    return node


async def descendants(session: AsyncSession, node: Node) -> list[Node]:
    rows = await session.execute(
        select(Node).where(Node.project_id == node.project_id, Node.path.like(f"{node.path}%"))
    )
    return [n for n in rows.scalars().all() if n.id != node.id]


async def delete_node(
    session: AsyncSession,
    project: Project,
    actor: User | None,
    node: Node,
    *,
    log: bool = True,
) -> int:
    if node.node_type == "milestone":
        raise invalid("固定节点「项目立项 / 项目结束」不可删除")
    subtree = await descendants(session, node)
    ids = [node.id, *[n.id for n in subtree]]
    now = datetime.now(UTC)
    for target in [node, *subtree]:
        target.deleted_at = now
    edges = (
        await session.execute(
            select(Edge).where(
                Edge.project_id == project.id,
                Edge.deleted_at.is_(None),
                (Edge.source_id.in_(ids)) | (Edge.target_id.in_(ids)),
            )
        )
    ).scalars().all()
    for edge in edges:
        edge.deleted_at = now
    await bump(project)
    if log:
        await log_activity(
            session,
            project,
            actor,
            "delete",
            "node",
            node.id,
            f"删除「{node.title}」及其 {len(subtree)} 个子节点、{len(edges)} 条连线",
            before=snapshot(node),
        )
    return len(edges)


async def restore_node(
    session: AsyncSession, project: Project, actor: User | None, node_id: UUID
) -> Node:
    node = await session.get(Node, node_id)
    if not node or node.project_id != project.id:
        raise not_found("节点不存在")
    node.deleted_at = None
    children = (
        await session.execute(
            select(Node).where(Node.project_id == project.id, Node.path.like(f"{node.path}%"))
        )
    ).scalars().all()
    for child in children:
        child.deleted_at = None
    await bump(project)
    await log_activity(
        session, project, actor, "restore", "node", node.id, f"恢复「{node.title}」"
    )
    return node


def find_cycle(
    edges: Iterable[Edge], source_id: UUID, target_id: UUID
) -> list[UUID] | None:
    """Return a path source->...->target if adding target->source would create a cycle."""
    adj: dict[UUID, list[UUID]] = defaultdict(list)
    for edge in edges:
        if edge.edge_type == "flow":
            adj[edge.source_id].append(edge.target_id)

    # adding target -> source creates a cycle iff target is reachable from source
    stack: list[tuple[UUID, list[UUID]]] = [(source_id, [source_id])]
    seen: set[UUID] = set()
    while stack:
        current, path = stack.pop()
        if current == target_id:
            return path
        if current in seen:
            continue
        seen.add(current)
        for nxt in adj.get(current, []):
            stack.append((nxt, [*path, nxt]))
    return None


async def create_edge(
    session: AsyncSession,
    project: Project,
    actor: User | None,
    payload: EdgeCreate,
    *,
    log: bool = True,
) -> Edge:
    if payload.source_id == payload.target_id:
        raise invalid("连线两端不能是同一个节点")
    source = await get_node(session, payload.source_id, project.id)
    target = await get_node(session, payload.target_id, project.id)

    if source.meta.get("role") == "end":
        raise AppError("INVALID_EDGE_ENDPOINT", "「项目结束」不能作为起点", 422)
    if target.meta.get("role") == "start":
        raise AppError("INVALID_EDGE_ENDPOINT", "「项目立项」不能作为终点", 422)

    existing = (
        await session.execute(
            select(Edge).where(
                Edge.source_id == payload.source_id,
                Edge.target_id == payload.target_id,
                Edge.edge_type == payload.edge_type,
            )
        )
    ).scalar_one_or_none()
    if existing and existing.deleted_at is None:
        raise conflict("DUPLICATE_EDGE", "这两个节点之间已存在同类连线")

    if payload.edge_type == "flow":
        # Adding source -> target closes a cycle iff target can already reach source.
        cycle = find_cycle(await alive_edges(session, project.id), payload.target_id, payload.source_id)
        if cycle:
            titles = {n.id: n.title for n in await alive_nodes(session, project.id)}
            chain = " → ".join(titles.get(nid, "…") for nid in [*cycle, payload.target_id])
            raise conflict(
                "CYCLE_DETECTED",
                f"该连线会形成环路：{chain}",
                {"cycle_node_ids": [str(n) for n in [*cycle, payload.target_id]]},
            )

    if existing:
        edge = existing
        edge.deleted_at = None
        edge.flow_kind = payload.flow_kind
        edge.label = payload.label
        edge.style = payload.style or {}
    else:
        edge = Edge(
            id=payload.id or uuid.uuid4(),
            project_id=project.id,
            source_id=payload.source_id,
            target_id=payload.target_id,
            edge_type=payload.edge_type,
            flow_kind=payload.flow_kind,
            label=payload.label,
            style=payload.style or {},
        )
        session.add(edge)
    await bump(project)
    if log:
        kind = {"flow": "流程", "ownership": "归属", "reference": "参考"}[payload.edge_type]
        await log_activity(
            session,
            project,
            actor,
            "create",
            "edge",
            edge.id,
            f"建立{kind}关系：{source.title} → {target.title}",
        )
    return edge


async def get_edge(session: AsyncSession, edge_id: UUID) -> Edge:
    edge = await session.get(Edge, edge_id)
    if not edge or edge.deleted_at is not None:
        raise not_found("连线不存在")
    return edge


async def delete_edge(
    session: AsyncSession, project: Project, actor: User | None, edge: Edge, *, log: bool = True
) -> None:
    edge.deleted_at = datetime.now(UTC)
    await bump(project)
    if log:
        await log_activity(
            session, project, actor, "delete", "edge", edge.id, f"删除连线 {edge.edge_type}"
        )


def to_node_out(node: Node) -> NodeOut:
    return NodeOut.model_validate(node)
