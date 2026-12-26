from __future__ import annotations

from collections import defaultdict
from uuid import UUID

from app.models import Edge, Node


def longest_flow_path(nodes: list[Node], edges: list[Edge]) -> list[UUID]:
    """Longest path (in node count) from the start milestone to the end milestone."""
    start = next((n for n in nodes if n.meta.get("role") == "start"), None)
    end = next((n for n in nodes if n.meta.get("role") == "end"), None)
    if not start or not end:
        return []

    adj: dict[UUID, list[UUID]] = defaultdict(list)
    indeg: dict[UUID, int] = defaultdict(int)
    flow = [e for e in edges if e.edge_type == "flow"]
    ids = {n.id for n in nodes}
    for edge in flow:
        if edge.source_id in ids and edge.target_id in ids:
            adj[edge.source_id].append(edge.target_id)
            indeg[edge.target_id] += 1

    # Kahn topological order
    queue = [n.id for n in nodes if indeg.get(n.id, 0) == 0]
    topo: list[UUID] = []
    while queue:
        current = queue.pop()
        topo.append(current)
        for nxt in adj.get(current, []):
            indeg[nxt] -= 1
            if indeg[nxt] == 0:
                queue.append(nxt)

    if len(topo) != len(ids):
        return []  # graph has a cycle, refuse to guess

    dist: dict[UUID, int] = defaultdict(lambda: -10**9)
    prev: dict[UUID, UUID | None] = {}
    dist[start.id] = 1
    prev[start.id] = None
    for current in topo:
        if dist[current] < 0:
            continue
        for nxt in adj.get(current, []):
            if dist[current] + 1 > dist[nxt]:
                dist[nxt] = dist[current] + 1
                prev[nxt] = current

    if dist[end.id] < 0:
        return []

    path: list[UUID] = []
    cursor: UUID | None = end.id
    while cursor is not None:
        path.append(cursor)
        cursor = prev.get(cursor)
    return list(reversed(path))

