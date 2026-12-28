"""关键路径（CPM）：算早开始/早完成、晚开始/晚完成、浮动时间，标出关键任务。

依赖只认 flow 连线（完成→开始），工期按工作日历折算。
"""

from __future__ import annotations

from datetime import date
from uuid import UUID

from app.models import Edge, Node, Project
from app.services import workcal


def compute_schedule(
    nodes: list[Node], edges: list[Edge], project: Project
) -> dict:
    calendar = project.calendar
    tasks = {
        node.id: node
        for node in nodes
        if node.node_type == "task"
        and node.deleted_at is None
        and node.start_date is not None
        and node.end_date is not None
    }
    project_start = project.start_date or min(
        (node.start_date for node in tasks.values()), default=date.today()
    )
    project_end = project.end_date or max(
        (node.end_date for node in tasks.values()), default=date.today()
    )

    preds: dict[UUID, list[UUID]] = {node_id: [] for node_id in tasks}
    succs: dict[UUID, list[UUID]] = {node_id: [] for node_id in tasks}
    for edge in edges:
        if edge.edge_type != "flow" or edge.deleted_at is not None:
            continue
        if edge.source_id in tasks and edge.target_id in tasks:
            preds[edge.target_id].append(edge.source_id)
            succs[edge.source_id].append(edge.target_id)

    durations = {
        node_id: workcal.duration(node.start_date, node.end_date, calendar)  # type: ignore[arg-type]
        for node_id, node in tasks.items()
    }

    # 拓扑排序（Kahn）；有环的节点留在环里，最后标成 unscheduled
    indegree = {node_id: len(preds[node_id]) for node_id in tasks}
    queue = [node_id for node_id, degree in indegree.items() if degree == 0]
    order: list[UUID] = []
    while queue:
        current = queue.pop(0)
        order.append(current)
        for nxt in succs[current]:
            indegree[nxt] -= 1
            if indegree[nxt] == 0:
                queue.append(nxt)

    es: dict[UUID, date] = {}
    ef: dict[UUID, date] = {}
    for node_id in order:
        node = tasks[node_id]
        earliest = node.start_date  # type: ignore[assignment]
        for pred in preds[node_id]:
            if pred not in ef:
                continue
            candidate = workcal.next_workday(
                workcal.add_workdays(ef[pred], 1, calendar), calendar
            )
            if candidate > earliest:
                earliest = candidate
        if earliest < project_start:
            earliest = workcal.next_workday(project_start, calendar)
        es[node_id] = earliest
        ef[node_id] = workcal.add_workdays(earliest, durations[node_id] - 1, calendar)

    ls: dict[UUID, date] = {}
    lf: dict[UUID, date] = {}
    latest_end = max(ef.values(), default=workcal.next_workday(project_end, calendar))
    for node_id in reversed(order):
        late_finish = latest_end
        for nxt in succs[node_id]:
            if nxt not in ls:
                continue
            candidate = workcal.sub_workdays(ls[nxt], 1, calendar)
            if candidate < late_finish:
                late_finish = candidate
        lf[node_id] = late_finish
        ls[node_id] = workcal.sub_workdays(late_finish, durations[node_id] - 1, calendar)

    items: list[dict] = []
    critical_ids: list[str] = []
    for node_id in order:
        total_float = (
            workcal.workdays_between(es[node_id], ls[node_id], calendar) - 1
            if ls[node_id] >= es[node_id]
            else 0
        )
        total_float = max(total_float, 0)
        critical = total_float == 0
        if critical:
            critical_ids.append(str(node_id))
        items.append(
            {
                "node_id": str(node_id),
                "title": tasks[node_id].title,
                "duration": durations[node_id],
                "es": es[node_id],
                "ef": ef[node_id],
                "ls": ls[node_id],
                "lf": lf[node_id],
                "float": total_float,
                "critical": critical,
            }
        )

    span = workcal.workdays_between(project_start, latest_end, calendar)
    return {
        "project_start": project_start,
        "project_end": latest_end,
        "workdays": span,
        "items": items,
        "critical_ids": critical_ids,
        "scheduled": len(order),
        "unscheduled": len(tasks) - len(order),
    }
