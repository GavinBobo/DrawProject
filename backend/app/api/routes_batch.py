from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import base_version, ensure_version, get_current_user, require_project
from app.db import get_session
from app.errors import invalid
from app.models import User
from app.schemas import BatchIn, BatchOut, NodeUpdate
from app.services import graph as graph_service

router = APIRouter(tags=["batch"])


@router.post("/projects/{project_id}/batch", response_model=BatchOut)
async def batch_ops(
    project_id: UUID,
    payload: BatchIn,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    base: int | None = Depends(base_version),
) -> BatchOut:
    project, _ = await require_project(session, project_id, user, "editor")
    ensure_version(project, base)
    applied = 0
    for op in payload.ops:
        kind = op.op
        if kind == "node.create":
            if not op.node:
                raise invalid("node.create 缺少 node 字段")
            await graph_service.create_node(session, project, user, op.node, log=False)
        elif kind == "node.update":
            if not op.node_id:
                raise invalid("node.update 缺少 node_id")
            node = await graph_service.get_node(session, op.node_id, project.id)
            patch = NodeUpdate(**(op.patch or {})).model_dump(exclude_unset=True)
            await graph_service.update_node(session, project, user, node, patch, log=False)
        elif kind == "node.move":
            if not op.node_id:
                raise invalid("node.move 缺少 node_id")
            node = await graph_service.get_node(session, op.node_id, project.id)
            await graph_service.move_node(
                session, project, user, node, op.parent_id, op.index, log=False
            )
        elif kind == "node.delete":
            if not op.node_id:
                raise invalid("node.delete 缺少 node_id")
            node = await graph_service.get_node(session, op.node_id, project.id)
            await graph_service.delete_node(session, project, user, node, log=False)
        elif kind == "node.restore":
            if not op.node_id:
                raise invalid("node.restore 缺少 node_id")
            await graph_service.restore_node(session, project, user, op.node_id)
        elif kind == "edge.create":
            if not op.edge:
                raise invalid("edge.create 缺少 edge 字段")
            await graph_service.create_edge(session, project, user, op.edge, log=False)
        elif kind == "edge.delete":
            if not op.edge_id:
                raise invalid("edge.delete 缺少 edge_id")
            edge = await graph_service.get_edge(session, op.edge_id)
            if edge.project_id != project.id:
                raise invalid("连线不属于该项目")
            await graph_service.delete_edge(session, project, user, edge, log=False)
        else:
            raise invalid(f"不支持的操作类型：{kind}")
        applied += 1

    if applied:
        await graph_service.log_activity(
            session, project, user, "batch", "project", project.id, f"批量提交 {applied} 项变更"
        )
    await session.commit()
    return BatchOut(graph_version=project.graph_version, applied=applied)
