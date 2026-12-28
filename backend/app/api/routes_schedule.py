"""关键路径与基线（计划 vs 实际）。"""

from __future__ import annotations

from datetime import UTC, date, datetime
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_project
from app.db import get_session
from app.errors import invalid, not_found
from app.models import Baseline, Node, User
from app.schemas import (
    BaselineCreate,
    BaselineMeta,
    BaselineOut,
    ScheduleOut,
)
from app.services import graph as graph_service
from app.services import workcal
from app.services.schedule import compute_schedule

router = APIRouter(tags=["schedule"])


@router.get("/projects/{project_id}/schedule", response_model=ScheduleOut)
async def project_schedule(
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> ScheduleOut:
    project, _ = await require_project(session, project_id, user, "viewer")
    nodes = await graph_service.alive_nodes(session, project.id)
    edges = await graph_service.alive_edges(session, project.id)
    return ScheduleOut(**compute_schedule(nodes, edges, project))


@router.get("/projects/{project_id}/calendar")
async def project_calendar(
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict:
    project, _ = await require_project(session, project_id, user, "viewer")
    return {"calendar": project.calendar}


@router.patch("/projects/{project_id}/calendar")
async def update_calendar(
    project_id: UUID,
    payload: dict,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict:
    project, _ = await require_project(session, project_id, user, "editor")
    workdays = payload.get("workdays")
    if not isinstance(workdays, list) or not workdays:
        raise invalid("至少要选一个工作日")
    cleaned: list[int] = []
    for value in workdays:
        try:
            day = int(value)
        except (TypeError, ValueError):
            raise invalid("工作日格式不正确") from None
        if not 1 <= day <= 7:
            raise invalid("工作日取值应在 1~7 之间")
        if day not in cleaned:
            cleaned.append(day)
    holidays: list[str] = []
    for raw in payload.get("holidays") or []:
        try:
            holidays.append(date.fromisoformat(str(raw)[:10]).isoformat())
        except ValueError:
            raise invalid("节假日日期格式不正确，应为 YYYY-MM-DD") from None
    project.calendar = {"workdays": sorted(cleaned), "holidays": sorted(set(holidays))}
    await session.commit()
    return {"calendar": project.calendar}


@router.get("/projects/{project_id}/baselines", response_model=list[BaselineMeta])
async def list_baselines(
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[BaselineMeta]:
    await require_project(session, project_id, user, "viewer")
    rows = (
        await session.execute(
            select(Baseline)
            .where(Baseline.project_id == project_id)
            .order_by(Baseline.created_at.desc())
        )
    ).scalars().all()
    return [
        BaselineMeta(
            id=row.id,
            project_id=row.project_id,
            name=row.name,
            created_by=row.created_by,
            created_at=row.created_at,
            count=len(row.items or []),
        )
        for row in rows
    ]


@router.post("/projects/{project_id}/baselines", response_model=BaselineMeta, status_code=201)
async def create_baseline(
    project_id: UUID,
    payload: BaselineCreate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> BaselineMeta:
    project, _ = await require_project(session, project_id, user, "editor")
    nodes = await graph_service.alive_nodes(session, project.id)
    items = [
        {
            "node_id": str(node.id),
            "title": node.title,
            "start": node.start_date.isoformat() if node.start_date else None,
            "end": node.end_date.isoformat() if node.end_date else None,
        }
        for node in nodes
        if node.node_type == "task" and node.start_date and node.end_date
    ]
    if not items:
        raise invalid("还没有排期中的任务，无法保存基线")
    baseline = Baseline(
        project_id=project_id,
        name=(payload.name or f"基线 {datetime.now(UTC).strftime('%m-%d %H:%M')}").strip(),
        created_by=user.id,
        items=items,
    )
    session.add(baseline)
    await session.commit()
    await session.refresh(baseline)
    return BaselineMeta(
        id=baseline.id,
        project_id=baseline.project_id,
        name=baseline.name,
        created_by=baseline.created_by,
        created_at=baseline.created_at,
        count=len(items),
    )


@router.get("/projects/{project_id}/baselines/{baseline_id}", response_model=BaselineOut)
async def get_baseline(
    project_id: UUID,
    baseline_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> BaselineOut:
    await require_project(session, project_id, user, "viewer")
    baseline = await session.get(Baseline, baseline_id)
    if baseline is None or baseline.project_id != project_id:
        raise not_found("基线不存在")
    return BaselineOut(
        id=baseline.id,
        project_id=baseline.project_id,
        name=baseline.name,
        created_at=baseline.created_at,
        items=baseline.items or [],
    )


@router.delete("/projects/{project_id}/baselines/{baseline_id}", status_code=204)
async def delete_baseline(
    project_id: UUID,
    baseline_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> None:
    await require_project(session, project_id, user, "editor")
    baseline = await session.get(Baseline, baseline_id)
    if baseline is None or baseline.project_id != project_id:
        raise not_found("基线不存在")
    await session.delete(baseline)
    await session.commit()
