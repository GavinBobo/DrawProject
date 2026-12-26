"""项目导出：Markdown / CSV / JSON，以及 Markdown 回灌解析。"""

from __future__ import annotations

import csv
import io
import json
import re
from datetime import date
from uuid import UUID

from app.models import Node

STATUS_LABEL = {"todo": "未开始", "doing": "进行中", "blocked": "受阻", "done": "已完成"}
LABEL_STATUS = {v: k for k, v in STATUS_LABEL.items()}


def _ordered(nodes: list[Node]) -> list[Node]:
    by_parent: dict[str | None, list[Node]] = {}
    for node in nodes:
        by_parent.setdefault(str(node.parent_id) if node.parent_id else None, []).append(node)
    for bucket in by_parent.values():
        bucket.sort(key=lambda n: (n.sort_key, n.title))

    result: list[Node] = []
    root_id = next((n.id for n in nodes if n.meta.get("role") == "start"), None)

    def walk(parent_key: str | None) -> None:
        for node in by_parent.get(parent_key, []):
            if node.meta.get("role") in ("start", "end"):
                continue
            result.append(node)
            walk(str(node.id))

    # 从「项目立项」出发，保证顺序与画布一致
    if root_id is not None:
        for lane in [n for n in nodes if n.node_type == "lane" and n.parent_id is None]:
            if lane not in by_parent.get(str(root_id), []):
                by_parent.setdefault(str(root_id), []).append(lane)

    walk(str(root_id) if root_id is not None else None)
    seen = {n.id for n in result}
    for node in nodes:
        if node.id not in seen and node.meta.get("role") not in ("start", "end"):
            result.append(node)
    return result


def _meta_suffix(node: Node) -> str:
    parts = [STATUS_LABEL.get(node.status or "", "未开始")]
    if node.start_date:
        parts.append(f"{node.start_date} ~ {node.end_date or node.start_date}")
    if node.priority:
        parts.append(node.priority)
    return " | ".join(parts)


def to_markdown(project_name: str, nodes: list[Node]) -> str:
    lines = [f"# {project_name}", ""]
    for node in _ordered(nodes):
        indent = "  " * max(node.depth - 1, 0)
        if node.node_type == "lane":
            # 列按层级输出 ## / ### / ####，回灌时才能还原父子关系
            lines.append(f"{'#' * (node.depth + 1)} {node.title}")
        else:
            lines.append(f"{indent}- {node.title} | {_meta_suffix(node)}")
    return "\n".join(lines) + "\n"


def to_csv(project_name: str, nodes: list[Node], member_names: dict[UUID, str]) -> str:
    by_id = {n.id: n for n in nodes}
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["项目", "列", "任务", "层级", "状态", "负责人", "开始", "结束", "进度", "描述"])

    def lane_of(node: Node) -> str:
        cursor = node
        while cursor is not None:
            if cursor.node_type == "lane":
                return cursor.title
            cursor = by_id.get(cursor.parent_id) if cursor.parent_id else None
        return ""

    for node in _ordered(nodes):
        if node.node_type != "task":
            continue
        writer.writerow(
            [
                project_name,
                lane_of(node),
                node.title,
                f"L{node.depth}",
                STATUS_LABEL.get(node.status or "", "未开始"),
                member_names.get(node.assignee_id, "") if node.assignee_id else "",
                node.start_date or "",
                node.end_date or "",
                node.progress if node.progress is not None else "",
                (node.description or "").replace("\n", " "),
            ]
        )
    return buffer.getvalue()


def to_json(project: dict, nodes: list[Node], edges: list, paths: list) -> str:
    payload = {
        "version": 1,
        "project": project,
        "nodes": [
            {
                "id": str(n.id),
                "parent_id": str(n.parent_id) if n.parent_id else None,
                "node_type": n.node_type,
                "title": n.title,
                "description": n.description,
                "depth": n.depth,
                "sort_key": n.sort_key,
                "start_date": n.start_date.isoformat() if n.start_date else None,
                "end_date": n.end_date.isoformat() if n.end_date else None,
                "status": n.status,
                "priority": n.priority,
                "color": n.color,
                "meta": n.meta or {},
            }
            for n in nodes
        ],
        "edges": [
            {
                "source_id": str(e.source_id),
                "target_id": str(e.target_id),
                "edge_type": e.edge_type,
                "flow_kind": e.flow_kind,
                "label": e.label,
            }
            for e in edges
        ],
        "main_paths": paths,
    }
    return json.dumps(payload, ensure_ascii=False, indent=2)


MARKDOWN_LANE = re.compile(r"^(?P<hashes>#{2,6})\s+(?P<title>.+?)\s*$")
MARKDOWN_TASK = re.compile(r"^(?P<indent>\s*)[-*]\s+(?P<body>.+?)\s*$")
DATE_RANGE = re.compile(r"(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})")


def parse_markdown(content: str) -> list[dict]:
    """把导出格式的 Markdown 解析成待创建节点，parent_index 指向 items 里的下标。"""
    items: list[dict] = []
    current_lane: int | None = None
    stack: list[tuple[int, int]] = []  # (indent, items 下标)
    lane_stack: list[tuple[int, int]] = []  # (列深度, items 下标)

    for raw in content.splitlines():
        lane_match = MARKDOWN_LANE.match(raw)
        if lane_match:
            depth = len(lane_match.group("hashes")) - 1
            while lane_stack and lane_stack[-1][0] >= depth:
                lane_stack.pop()
            parent_index = lane_stack[-1][1] if lane_stack else None
            items.append(
                {
                    "node_type": "lane",
                    "title": lane_match.group("title"),
                    "parent_index": parent_index,
                }
            )
            current_lane = len(items) - 1
            lane_stack.append((depth, current_lane))
            stack = []
            continue

        task_match = MARKDOWN_TASK.match(raw)
        if not task_match:
            continue

        indent = len(task_match.group("indent").replace("\t", "  "))
        parts = [p.strip() for p in task_match.group("body").split("|")]
        title = parts[0]
        status = None
        start = end = None
        for part in parts[1:]:
            if part in LABEL_STATUS:
                status = LABEL_STATUS[part]
            found = DATE_RANGE.search(part)
            if found:
                start, end = found.group(1), found.group(2)

        while stack and stack[-1][0] >= indent:
            stack.pop()
        parent_index = stack[-1][1] if stack else current_lane
        items.append(
            {
                "node_type": "task",
                "title": title,
                "parent_index": parent_index,
                "status": status,
                "start_date": start,
                "end_date": end,
            }
        )
        stack.append((indent, len(items) - 1))

    return items
