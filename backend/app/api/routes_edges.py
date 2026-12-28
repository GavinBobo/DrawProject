from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import base_version, ensure_version, get_current_user, require_project
from app.db import get_session
from app.models import User
from app.schemas import EdgeCreate, EdgeOut, EdgeUpdate
from app.services import graph as graph_service

router = APIRouter(tags=["edges"])


@router.post("/projects/{project_id}/edges", response_model=EdgeOut, status_code=201)
async def create_edge(
    project_id: UUID,
    payload: EdgeCreate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    base: int | None = Depends(base_version),
) -> EdgeOut:
    project, _ = await require_project(session, project_id, user, "editor")
    ensure_version(project, base)
    edge = await graph_service.create_edge(session, project, user, payload)
    await session.commit()
    return EdgeOut.model_validate(edge)


@router.patch("/edges/{edge_id}", response_model=EdgeOut)
async def update_edge(
    edge_id: UUID,
    payload: EdgeUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    base: int | None = Depends(base_version),
) -> EdgeOut:
    edge = await graph_service.get_edge(session, edge_id)
    project, _ = await require_project(session, edge.project_id, user, "editor")
    ensure_version(project, base)
    data = payload.model_dump(exclude_unset=True)
    for key, value in data.items():
        setattr(edge, key, value)
    await graph_service.bump(project)
    await session.commit()
    return EdgeOut.model_validate(edge)


@router.delete("/edges/{edge_id}")
async def delete_edge(
    edge_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    base: int | None = Depends(base_version),
) -> dict[str, int]:
    edge = await graph_service.get_edge(session, edge_id)
    project, _ = await require_project(session, edge.project_id, user, "editor")
    ensure_version(project, base)
    await graph_service.delete_edge(session, project, user, edge)
    await session.commit()
    return {"graph_version": project.graph_version}
