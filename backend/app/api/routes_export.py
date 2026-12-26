from datetime import date
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_project
from app.db import get_session
from app.errors import invalid
from app.models import Project, User
from app.schemas import NodeCreate
from app.services import graph as graph_service
from app.services.exporting import parse_markdown, to_csv, to_json, to_markdown

router = APIRouter(tags=["export"])


def _disposition(project: Project, suffix: str) -> str:
    """HTTP 头只能是 latin-1，中文文件名走 RFC 5987 的 filename*。"""
    safe = "".join(ch for ch in project.name if ch not in '\\/:*?"<>|').strip() or "project"
    real = f"{safe}-{date.today().isoformat()}.{suffix}"
    fallback = f"project-{date.today().isoformat()}.{suffix}"
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(real)}"


@router.get("/projects/{project_id}/export")
async def export_project(
    project_id: UUID,
    format: str = Query(default="md", pattern="^(md|csv|json)$"),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> Response:
    project, _ = await require_project(session, project_id, user)
    nodes = await graph_service.alive_nodes(session, project_id)

    if format == "md":
        body = to_markdown(project.name, nodes)
        return Response(
            content=body.encode("utf-8"),
            media_type="text/markdown; charset=utf-8",
            headers={"Content-Disposition": _disposition(project, "md")},
        )

    if format == "csv":
        edges = await graph_service.alive_edges(session, project_id)
        _ = edges
        members = await graph_service.load_members(session, project_id)
        names = {m.user_id: m.display_name for m in members}
        # Excel 需要 BOM 才不会把中文显示成乱码
        body = "\ufeff" + to_csv(project.name, nodes, names)
        return Response(
            content=body.encode("utf-8"),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": _disposition(project, "csv")},
        )

    edges = await graph_service.alive_edges(session, project_id)
    paths = await graph_service.load_main_paths(session, project_id)
    body = to_json(
        {
            "id": str(project.id),
            "name": project.name,
            "description": project.description,
            "start_date": project.start_date.isoformat() if project.start_date else None,
            "end_date": project.end_date.isoformat() if project.end_date else None,
        },
        nodes,
        edges,
        [{"name": p.name, "color": p.color, "node_ids": [str(i) for i in p.node_ids]} for p in paths],
    )
    return Response(
        content=body.encode("utf-8"),
        media_type="application/json; charset=utf-8",
        headers={"Content-Disposition": _disposition(project, "json")},
    )


class ImportIn(BaseModel):
    format: str = Field(default="md", pattern="^(md)$")
    content: str = Field(min_length=1, max_length=500_000)


@router.post("/projects/{project_id}/import")
async def import_markdown(
    project_id: UUID,
    payload: ImportIn,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, int]:
    project, _ = await require_project(session, project_id, user, "editor")
    items = parse_markdown(payload.content)
    if not items:
        raise invalid("没有解析到任何列或任务，请检查格式（## 列名 / - 任务）")

    created: dict[int, UUID] = {}
    lanes = tasks = 0
    for index, item in enumerate(items):
        parent_index = item.get("parent_index")
        parent_id = created.get(parent_index) if parent_index is not None else None
        if item["node_type"] == "task" and parent_id is None:
            continue
        node = await graph_service.create_node(
            session,
            project,
            user,
            NodeCreate(
                node_type=item["node_type"],
                title=item["title"],
                parent_id=parent_id,
                status=item.get("status"),
                start_date=date.fromisoformat(item["start_date"]) if item.get("start_date") else None,
                end_date=date.fromisoformat(item["end_date"]) if item.get("end_date") else None,
            ),
            log=False,
        )
        created[index] = node.id
        if item["node_type"] == "lane":
            lanes += 1
        else:
            tasks += 1

    await graph_service.log_activity(
        session, project, user, "import", "project", project.id, f"导入 {lanes} 个列、{tasks} 个任务"
    )
    await session.commit()
    return {"lanes": lanes, "tasks": tasks, "graph_version": project.graph_version}
