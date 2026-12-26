"""Dev helper: create/delete a deliberately broken main path to test the UI warning."""

import sys

import httpx

BASE = "http://127.0.0.1:8000/api/v1"


def main() -> None:
    action = sys.argv[1] if len(sys.argv) > 1 else "create"
    client = httpx.Client(base_url=BASE, timeout=20)
    token = client.post(
        "/auth/login", json={"email": "demo@pfb.local", "password": "demo1234"}
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    project = client.get("/projects", headers=headers).json()[0]
    pid = project["id"]

    if action == "delete":
        for path in client.get(f"/projects/{pid}/main-paths", headers=headers).json():
            if path["name"] == "断线测试":
                client.delete(f"/main-paths/{path['id']}", headers=headers)
                print("deleted broken path")
        return

    graph = client.get(f"/projects/{pid}/graph", headers=headers).json()
    start = next(n for n in graph["nodes"] if n["meta"].get("role") == "start")
    end = next(n for n in graph["nodes"] if n["meta"].get("role") == "end")
    test_lane = next(n for n in graph["nodes"] if n["title"] == "测试")
    response = client.post(
        f"/projects/{pid}/main-paths",
        headers=headers,
        json={
            "name": "断线测试",
            "color": "#f59e0b",
            "node_ids": [start["id"], test_lane["id"], end["id"]],
        },
    )
    print("create:", response.status_code, response.json().get("node_ids"))


if __name__ == "__main__":
    main()
