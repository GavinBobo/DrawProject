"""Seed a ~1000-node project and measure the hot endpoints.

Usage: python scripts/load_test.py [node_target]
"""

from __future__ import annotations

import statistics
import sys
import time
import uuid

import httpx

if hasattr(sys.stdout, "reconfigure"):
    if sys.stdout.isatty():
        sys.stdout.reconfigure(errors="replace")
    else:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

BASE = "http://127.0.0.1:8000/api/v1"
EMAIL = "load@example.com"
PASSWORD = "load12345"


def timed(fn, rounds: int = 5) -> tuple[float, float, float]:
    samples = []
    for _ in range(rounds):
        start = time.perf_counter()
        fn()
        samples.append((time.perf_counter() - start) * 1000)
    return min(samples), statistics.median(samples), max(samples)


def main() -> int:
    target = int(sys.argv[1]) if len(sys.argv) > 1 else 1000
    client = httpx.Client(base_url=BASE, timeout=120)

    response = client.post(
        "/auth/register",
        json={"email": EMAIL, "password": PASSWORD, "display_name": "压测账号"},
    )
    if response.status_code == 409:
        response = client.post("/auth/login", json={"email": EMAIL, "password": PASSWORD})
    token = response.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    name = f"负载测试 {target} 节点"
    for project in client.get("/projects", headers=headers).json():
        if project["name"] == name:
            client.delete(f"/projects/{project['id']}", headers=headers)

    lanes = [f"阶段{i:02d}" for i in range(1, 21)]
    graph = client.post(
        "/projects",
        headers=headers,
        json={
            "name": name,
            "start_date": "2026-01-01",
            "end_date": "2026-12-31",
            "template_lanes": lanes,
        },
    ).json()
    project_id = graph["project"]["id"]
    lane_ids = {n["title"]: n["id"] for n in graph["nodes"] if n["node_type"] == "lane"}

    tasks_per_lane = max(1, (target - len(lanes) - 2) // len(lanes))
    ops: list[dict] = []
    made = 0
    day = 1
    for lane_title, lane_id in lane_ids.items():
        for index in range(tasks_per_lane):
            month = 1 + (index % 12)
            start = f"2026-{month:02d}-{day:02d}"
            end = f"2026-{month:02d}-{min(day + 4, 28):02d}"
            ops.append(
                {
                    "op": "node.create",
                    "node": {
                        "id": str(uuid.uuid4()),
                        "node_type": "task",
                        "title": f"{lane_title}-任务{index + 1}",
                        "parent_id": lane_id,
                        "start_date": start,
                        "end_date": end,
                        "status": ["todo", "doing", "done", "blocked"][index % 4],
                    },
                }
            )
            made += 1
            day = 1 + (day % 27)

    for chunk_start in range(0, len(ops), 100):
        chunk = ops[chunk_start : chunk_start + 100]
        response = client.post(
            f"/projects/{project_id}/batch", headers=headers, json={"ops": chunk}
        )
        if response.status_code >= 400:
            print("batch failed:", response.status_code, response.text[:200])
            return 1

    size = len(client.get(f"/projects/{project_id}/graph", headers=headers).content)
    graph_stats = timed(lambda: client.get(f"/projects/{project_id}/graph", headers=headers))
    month_stats = timed(
        lambda: client.get(
            f"/projects/{project_id}/timeline", headers=headers, params={"granularity": "month"}
        )
    )
    week_stats = timed(
        lambda: client.get(
            f"/projects/{project_id}/timeline", headers=headers, params={"granularity": "week"}
        )
    )
    list_stats = timed(lambda: client.get("/projects", headers=headers))

    sample_node = ops[0]["node"]["id"]
    patch_stats = timed(
        lambda: client.patch(f"/nodes/{sample_node}", headers=headers, json={"status": "doing"})
    )

    def fmt(label: str, stats: tuple[float, float, float]) -> str:
        return f"{label:<26} min {stats[0]:6.1f}ms  p50 {stats[1]:6.1f}ms  max {stats[2]:6.1f}ms"

    print(f"project: {project_id}")
    print(f"nodes:   {made + len(lanes) + 2} (tasks {made})")
    print(f"graph:   {size / 1024:.0f} KB uncompressed")
    print(fmt("GET /graph", graph_stats))
    print(fmt("GET /timeline month", month_stats))
    print(fmt("GET /timeline week", week_stats))
    print(fmt("GET /projects", list_stats))
    print(fmt("PATCH /nodes/{id}", patch_stats))
    return 0


if __name__ == "__main__":
    sys.exit(main())
