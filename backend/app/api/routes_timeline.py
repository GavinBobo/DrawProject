from datetime import date, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_project
from app.db import get_session
from app.models import User
from app.schemas import TimelineOut
from app.services import graph as graph_service
from app.services.timeline import build_timeline

router = APIRouter(tags=["timeline"])


@router.get("/projects/{project_id}/timeline", response_model=TimelineOut)
async def get_timeline(
    project_id: UUID,
    granularity: str = Query(default="week", pattern="^(year|month|week|day)$"),
    from_date: date | None = Query(default=None, alias="from"),
    to_date: date | None = Query(default=None, alias="to"),
    node_id: UUID | None = Query(default=None, description="仅统计该节点子树（可选）"),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> TimelineOut:
    project, _ = await require_project(session, project_id, user)
    nodes = await graph_service.alive_nodes(session, project_id)

    if node_id:
        root = next((n for n in nodes if n.id == node_id), None)
        if root:
            nodes = [n for n in nodes if n.path.startswith(root.path)]

    start = from_date or project.start_date or date.today()
    end = to_date or project.end_date or (start + timedelta(days=90))
    if granularity == "year":
        start = start.replace(month=1, day=1)
        end = end.replace(month=12, day=31)
    if start > end:
        start, end = end, start
    return build_timeline(nodes, granularity, start, end)
