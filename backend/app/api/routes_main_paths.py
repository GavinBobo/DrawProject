import uuid
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_project
from app.db import get_session
from app.errors import not_found
from app.models import MainPath, MainPathNode, User
from app.schemas import MainPathCreate, MainPathOut, MainPathUpdate
from app.services import graph as graph_service
from app.services.paths import longest_flow_path

router = APIRouter(tags=["main-paths"])


async def save_path(
    session: AsyncSession, project, payload: MainPathCreate, is_auto: bool
) -> MainPathOut:
    path = MainPath(
        id=uuid.uuid4(),
        project_id=project.id,
        name=payload.name,
        color=payload.color,
        is_auto=is_auto,
    )
    session.add(path)
    for seq, node_id in enumerate(payload.node_ids):
        session.add(MainPathNode(path_id=path.id, node_id=node_id, seq=seq))
    await graph_service.bump(project)
    await session.flush()
    return MainPathOut(
        id=path.id,
        name=path.name,
        color=path.color,
        is_auto=path.is_auto,
        node_ids=payload.node_ids,
    )


@router.get("/projects/{project_id}/main-paths", response_model=list[MainPathOut])
async def list_paths(
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[MainPathOut]:
    await require_project(session, project_id, user)
    return await graph_service.load_main_paths(session, project_id)


@router.post("/projects/{project_id}/main-paths", response_model=MainPathOut, status_code=201)
async def create_path(
    project_id: UUID,
    payload: MainPathCreate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> MainPathOut:
    project, _ = await require_project(session, project_id, user, "editor")
    node_ids = payload.node_ids
    if not node_ids:
        nodes = await graph_service.alive_nodes(session, project_id)
        edges = await graph_service.alive_edges(session, project_id)
        node_ids = longest_flow_path(nodes, edges)
        if not node_ids:
            raise not_found("当前图还没有从立项到结束的完整流程链路")
    path = await save_path(
        session,
        project,
        MainPathCreate(name=payload.name, color=payload.color, node_ids=node_ids),
        False,
    )
    await session.commit()
    return path


@router.post("/projects/{project_id}/main-paths/auto", response_model=MainPathOut, status_code=201)
async def auto_path(
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> MainPathOut:
    project, _ = await require_project(session, project_id, user, "editor")
    nodes = await graph_service.alive_nodes(session, project_id)
    edges = await graph_service.alive_edges(session, project_id)
    node_ids = longest_flow_path(nodes, edges)
    if not node_ids:
        raise not_found("当前图还没有从立项到结束的完整流程链路")

    old = (
        await session.execute(
            select(MainPath).where(MainPath.project_id == project_id, MainPath.is_auto.is_(True))
        )
    ).scalars().all()
    for path in old:
        await session.execute(delete(MainPathNode).where(MainPathNode.path_id == path.id))
        await session.delete(path)

    existing = (
        await session.execute(select(MainPath).where(MainPath.project_id == project_id))
    ).scalars().all()
    saved = await save_path(
        session,
        project,
        MainPathCreate(name=f"自动主线 {len(existing) + 1}", color="#E5484D", node_ids=node_ids),
        True,
    )
    await session.commit()
    return saved


@router.patch("/main-paths/{path_id}", response_model=MainPathOut)
async def update_path(
    path_id: UUID,
    payload: MainPathUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> MainPathOut:
    path = await session.get(MainPath, path_id)
    if not path:
        raise not_found("主线不存在")
    project, _ = await require_project(session, path.project_id, user, "editor")
    data = payload.model_dump(exclude_unset=True)
    if data.get("name"):
        path.name = data["name"]
    if data.get("color"):
        path.color = data["color"]
    if data.get("node_ids") is not None:
        await session.execute(delete(MainPathNode).where(MainPathNode.path_id == path.id))
        for seq, node_id in enumerate(data["node_ids"]):
            session.add(MainPathNode(path_id=path.id, node_id=node_id, seq=seq))
    await graph_service.bump(project)
    await session.commit()
    links = (
        await session.execute(
            select(MainPathNode.node_id)
            .where(MainPathNode.path_id == path.id)
            .order_by(MainPathNode.seq)
        )
    ).scalars().all()
    return MainPathOut(
        id=path.id, name=path.name, color=path.color, is_auto=path.is_auto, node_ids=list(links)
    )


@router.delete("/main-paths/{path_id}", status_code=204)
async def delete_path(
    path_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> None:
    path = await session.get(MainPath, path_id)
    if not path:
        raise not_found("主线不存在")
    project, _ = await require_project(session, path.project_id, user, "editor")
    await session.execute(delete(MainPathNode).where(MainPathNode.path_id == path.id))
    await session.delete(path)
    await graph_service.bump(project)
    await session.commit()
