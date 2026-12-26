"""Dev helper：删掉某个项目的所有列（复现 / 回归「空项目」场景）。

用法：python scripts/strip_lanes.py 项目名
"""

import sys

import httpx

if hasattr(sys.stdout, "reconfigure"):
    if sys.stdout.isatty():
        sys.stdout.reconfigure(errors="replace")
    else:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

BASE = "http://127.0.0.1:8000/api/v1"
NAME = sys.argv[1] if len(sys.argv) > 1 else "死角验证"


def main() -> None:
    client = httpx.Client(base_url=BASE, timeout=20)
    token = client.post(
        "/auth/login", json={"email": "demo@pfb.local", "password": "demo1234"}
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    project = next(p for p in client.get("/projects", headers=headers).json() if p["name"] == NAME)
    graph = client.get(f"/projects/{project['id']}/graph", headers=headers).json()
    for lane in [n for n in graph["nodes"] if n["node_type"] == "lane"]:
        print("delete", lane["title"], client.delete(f"/nodes/{lane['id']}", headers=headers).status_code)
    after = client.get(f"/projects/{project['id']}/graph", headers=headers).json()
    print("remaining:", [(n["node_type"], n["title"]) for n in after["nodes"]])
    print("project_id:", project["id"])


if __name__ == "__main__":
    main()
