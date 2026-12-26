"""Quick smoke report against a running API (dev helper)."""

from collections import Counter

import httpx

import sys

if hasattr(sys.stdout, "reconfigure"):
    if sys.stdout.isatty():
        sys.stdout.reconfigure(errors="replace")
    else:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

BASE = "http://127.0.0.1:8000/api/v1"


def main() -> None:
    client = httpx.Client(base_url=BASE, timeout=20)
    token = client.post(
        "/auth/login", json={"email": "demo@pfb.local", "password": "demo1234"}
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    projects = client.get("/projects", headers=headers).json()
    project = projects[0]
    print("project:", project["name"], "tasks:", project["node_count"], "done:", project["done_count"])
    graph = client.get(f"/projects/{project['id']}/graph", headers=headers).json()
    print("nodes:", len(graph["nodes"]), dict(Counter(n["node_type"] for n in graph["nodes"])))
    print("edges:", len(graph["edges"]), dict(Counter(e["edge_type"] for e in graph["edges"])))
    print("paths:", [(p["name"], len(p["node_ids"])) for p in graph["main_paths"]])
    for granularity in ("year", "month", "week"):
        data = client.get(
            f"/projects/{project['id']}/timeline", params={"granularity": granularity}, headers=headers
        ).json()
        print(
            f"timeline[{granularity}]:",
            "buckets",
            len(data["buckets"]),
            "items",
            len(data["items"]),
            "unscheduled",
            data["unscheduled"],
        )
    activities = client.get(f"/projects/{project['id']}/activities", headers=headers).json()
    print("activities:", len(activities), activities[0]["summary"] if activities else "-")


if __name__ == "__main__":
    main()
