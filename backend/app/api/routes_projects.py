import uuid
from datetime import UTC, date, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_project
from app.db import get_session
from app.errors import invalid, not_found
from app.models import Edge, Node, Page, Project, ProjectMember, User
from app.schemas import EdgeOut, GraphOut, ProjectCreate, ProjectOut, ProjectUpdate
from app.services import graph as graph_service

router = APIRouter(tags=["projects"])

DEFAULT_LANE_TITLE = "待补充"
LANE_PALETTE = ["#4F86F7", "#12A594", "#8E4EC6", "#F76B15", "#E5484D", "#0EA5E9", "#A855F7"]


async def scaffold_project(
    session: AsyncSession,
    user: User,
    payload: ProjectCreate,
) -> Project:
    start = payload.start_date or date.today()
    end = payload.end_date or (start + timedelta(days=90))
    if start > end:
        raise invalid("项目开始日期不能晚于结束日期")
    project = Project(
        id=uuid.uuid4(),
        name=payload.name.strip(),
        description=payload.description,
        start_date=start,
        end_date=end,
        timezone=payload.timezone,
        owner_id=user.id,
        graph_version=1,
    )
    session.add(project)
    session.add(ProjectMember(project_id=project.id, user_id=user.id, role="owner"))
    await session.flush()
    # 每个项目默认带一个看板页，它就是底部标签栏的第一页（先 flush 项目，保证外键顺序）
    session.add(
        Page(
            project_id=project.id,
            kind="board",
            title="看板",
            sort_key=0,
            content={},
            created_by=user.id,
        )
    )
    await session.flush()

    start_node = Node(
        project_id=project.id,
        node_type="milestone",
        title="项目立项",
        depth=0,
        sort_key=0,
        path="/",
        start_date=start,
        color="#12A594",
        meta={"role": "start"},
    )
    end_node = Node(
        project_id=project.id,
        node_type="milestone",
        title="项目结束",
        depth=0,
        sort_key=10_000_000,
        path="/",
        start_date=end,
        color="#E5484D",
        meta={"role": "end"},
    )
    session.add_all([start_node, end_node])

    lane_titles = payload.template_lanes or [DEFAULT_LANE_TITLE]
    lanes: list[Node] = []
    for index, title in enumerate(lane_titles):
        lane = Node(
            project_id=project.id,
            node_type="lane",
            title=title,
            depth=1,
            sort_key=(index + 1) * 1024,
            path="/",
            color=LANE_PALETTE[index % len(LANE_PALETTE)],
        )
        session.add(lane)
        lanes.append(lane)

    await session.flush()
    for lane in lanes:
        lane.path = f"/{lane.id}/"
    start_node.path = f"/{start_node.id}/"
    end_node.path = f"/{end_node.id}/"

    chain = [start_node, *lanes, end_node]
    for source, target in zip(chain, chain[1:], strict=False):
        session.add(
            Edge(
                project_id=project.id,
                source_id=source.id,
                target_id=target.id,
                edge_type="flow",
                flow_kind="FS",
            )
        )
    await session.commit()
    await session.refresh(project)
    return project


@router.get("/projects", response_model=list[ProjectOut])
async def list_projects(
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
) -> list[ProjectOut]:
    rows = await session.execute(
        select(Project, ProjectMember.role)
        .join(ProjectMember, ProjectMember.project_id == Project.id)
        .where(ProjectMember.user_id == user.id, Project.deleted_at.is_(None))
        .order_by(Project.updated_at.desc())
    )
    result: list[ProjectOut] = []
    for project, role in rows.all():
        counts = (
            await session.execute(
                select(
                    func.count(Node.id).filter(Node.node_type == "task"),
                    func.count(Node.id).filter(Node.status == "done"),
                ).where(Node.project_id == project.id, Node.deleted_at.is_(None))
            )
        ).one()
        item = graph_service.project_out(project, role)
        item.node_count = counts[0] or 0
        item.done_count = counts[1] or 0
        result.append(item)
    return result


@router.post("/projects", response_model=GraphOut, status_code=201)
async def create_project(
    payload: ProjectCreate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> GraphOut:
    project = await scaffold_project(session, user, payload)
    return await build_graph(session, project, "owner")


async def build_graph(session: AsyncSession, project: Project, role: str | None) -> GraphOut:
    nodes = await graph_service.alive_nodes(session, project.id)
    edges = await graph_service.alive_edges(session, project.id)
    return GraphOut(
        project=graph_service.project_out(project, role),
        graph_version=project.graph_version,
        nodes=[graph_service.to_node_out(n) for n in nodes],
        edges=[EdgeOut.model_validate(e) for e in edges],
        main_paths=await graph_service.load_main_paths(session, project.id),
        members=await graph_service.load_members(session, project.id),
    )


@router.get("/projects/{project_id}", response_model=ProjectOut)
async def get_project(
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> ProjectOut:
    project, role = await require_project(session, project_id, user)
    return graph_service.project_out(project, role)


@router.patch("/projects/{project_id}", response_model=ProjectOut)
async def update_project(
    project_id: UUID,
    payload: ProjectUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> ProjectOut:
    project, role = await require_project(session, project_id, user, "editor")
    data = payload.model_dump(exclude_unset=True)
    next_start = data.get("start_date", project.start_date)
    next_end = data.get("end_date", project.end_date)
    if next_start and next_end and next_start > next_end:
        raise invalid("项目开始日期不能晚于结束日期", {"start_date": str(next_start), "end_date": str(next_end)})
    for key, value in data.items():
        setattr(project, key, value)
    await graph_service.bump(project)
    await session.commit()
    return graph_service.project_out(project, role)


@router.delete("/projects/{project_id}", status_code=204)
async def delete_project(
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> None:
    # 删除 / 归档切换属于项目管理动作，归档后也应允许
    project, _ = await require_project(session, project_id, user, "owner", allow_archived=True)
    project.deleted_at = datetime.now(UTC)
    await session.commit()


@router.post("/projects/{project_id}/archive", response_model=ProjectOut)
async def archive_project(
    project_id: UUID,
    archived: bool = Query(default=True),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> ProjectOut:
    project, role = await require_project(session, project_id, user, "owner", allow_archived=True)
    project.archived_at = datetime.now(UTC) if archived else None
    await session.commit()
    return graph_service.project_out(project, role)


@router.get("/projects/{project_id}/graph", response_model=GraphOut)
async def get_graph(
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> GraphOut:
    project, role = await require_project(session, project_id, user)
    return await build_graph(session, project, role)


@router.get("/projects/{project_id}/version")
async def get_version(
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, int]:
    project, _ = await require_project(session, project_id, user)
    return {"graph_version": project.graph_version}
