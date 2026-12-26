"""Dev helper: nest one task under another in the demo project (to eyeball the layout)."""

import httpx

BASE = "http://127.0.0.1:8000/api/v1"


def main() -> None:
    client = httpx.Client(base_url=BASE, timeout=20)
    token = client.post(
        "/auth/login", json={"email": "demo@pfb.local", "password": "demo1234"}
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    project = client.get("/projects", headers=headers).json()[0]
    pid = project["id"]
    graph = client.get(f"/projects/{pid}/graph", headers=headers).json()

    def by_title(title: str) -> dict:
        return next(n for n in graph["nodes"] if n["title"] == title)

    child = by_title("客户确认稿")
    parent = by_title("视觉稿与设计规范")
    response = client.patch(
        f"/nodes/{child['id']}/move",
        headers=headers,
        json={"parent_id": parent["id"], "index": 0},
    )
    print("move:", response.status_code, response.json().get("depth"))


if __name__ == "__main__":
    main()
