"""Print the latest activity entries of the first project (dev helper)."""

import httpx

BASE = "http://127.0.0.1:8000/api/v1"


def main() -> None:
    client = httpx.Client(base_url=BASE, timeout=20)
    token = client.post(
        "/auth/login", json={"email": "demo@pfb.local", "password": "demo1234"}
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    project = client.get("/projects", headers=headers).json()[0]
    rows = client.get(f"/projects/{project['id']}/activities", headers=headers).json()
    for row in rows[:14]:
        print(row["created_at"][11:19], row["action"], row["summary"])


if __name__ == "__main__":
    main()
