from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import base_version, ensure_version, get_current_user, require_project
from app.db import get_session
from app.models import User
from app.schemas import NodeCreate, NodeMove, NodeOut, NodeUpdate
from app.services import graph as graph_service

router = APIRouter(tags=["nodes"])


@router.post("/projects/{project_id}/nodes", response_model=NodeOut, status_code=201)
async def create_node(
    project_id: UUID,
    payload: NodeCreate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    base: int | None = Depends(base_version),
) -> NodeOut:
    project, _ = await require_project(session, project_id, user, "editor")
    ensure_version(project, base)
    node = await graph_service.create_node(session, project, user, payload)
    await session.commit()
    return graph_service.to_node_out(node)


@router.patch("/nodes/{node_id}", response_model=NodeOut)
async def update_node(
    node_id: UUID,
    payload: NodeUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    base: int | None = Depends(base_version),
) -> NodeOut:
    node = await graph_service.get_node(session, node_id)
    project, _ = await require_project(session, node.project_id, user, "editor")
    ensure_version(project, base)
    patch = {k: v for k, v in payload.model_dump(exclude_unset=True).items()}
    node = await graph_service.update_node(session, project, user, node, patch)
    await session.commit()
    return graph_service.to_node_out(node)


@router.patch("/nodes/{node_id}/move", response_model=NodeOut)
async def move_node(
    node_id: UUID,
    payload: NodeMove,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    base: int | None = Depends(base_version),
) -> NodeOut:
    node = await graph_service.get_node(session, node_id)
    project, _ = await require_project(session, node.project_id, user, "editor")
    ensure_version(project, base)
    node = await graph_service.move_node(
        session, project, user, node, payload.parent_id, payload.index
    )
    await session.commit()
    return graph_service.to_node_out(node)


@router.delete("/nodes/{node_id}")
async def delete_node(
    node_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    base: int | None = Depends(base_version),
) -> dict[str, int]:
    node = await graph_service.get_node(session, node_id)
    project, _ = await require_project(session, node.project_id, user, "editor")
    ensure_version(project, base)
    removed_edges = await graph_service.delete_node(session, project, user, node)
    await session.commit()
    return {"removed_edges": removed_edges, "graph_version": project.graph_version}
