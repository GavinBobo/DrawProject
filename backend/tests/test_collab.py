import pytest

from tests.conftest import register

pytestmark = pytest.mark.anyio


async def make_project(client, headers):
    response = await client.post(
        "/projects",
        json={
            "name": "协作测试",
            "start_date": "2026-01-05",
            "end_date": "2026-03-31",
            "template_lanes": ["需求"],
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


async def add_member(client, headers, project_id, email, role="editor"):
    await register(client, email, email.split("@")[0])
    response = await client.post(
        f"/projects/{project_id}/members",
        json={"email": email, "role": role},
        headers=headers,
    )
    assert response.status_code in (200, 201), response.text
    return response


async def test_comment_mention_creates_notification(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    await add_member(client, auth, project_id, "b@example.com")

    members = (await client.get(f"/projects/{project_id}/members", headers=auth)).json()
    target = next(m for m in members if m["email"] == "b@example.com")

    created = await client.post(
        f"/nodes/{lane['id']}/comments",
        json={"body": "@b 这块今天能给吗？", "mention_user_ids": [target["user_id"]]},
        headers=auth,
    )
    assert created.status_code == 201, created.text
    payload = created.json()
    assert payload["author_name"] == "项目负责人"
    assert payload["mention_names"] == ["b"]

    # 被 @ 的人能收到站内通知
    headers_b = {
        "Authorization": (
            await client.post(
                "/auth/login", json={"email": "b@example.com", "password": "secret123"}
            )
        ).json()["access_token"]
    }
    headers_b = {"Authorization": f"Bearer {headers_b['Authorization']}"}
    inbox = await client.get("/notifications", headers=headers_b)
    assert inbox.status_code == 200, inbox.text
    assert len(inbox.json()) == 1
    assert inbox.json()[0]["kind"] == "mention"

    # 作者自己不会被通知
    mine = await client.get("/notifications", headers=auth)
    assert mine.json() == []

    read = await client.post("/notifications/read", json={"all": True}, headers=headers_b)
    assert read.status_code == 204
    unread = await client.get("/notifications", params={"unread_only": True}, headers=headers_b)
    assert unread.json() == []


async def test_comment_on_page_and_assignee_notified(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    await add_member(client, auth, project_id, "c@example.com")
    members = (await client.get(f"/projects/{project_id}/members", headers=auth)).json()
    owner = next(m for m in members if m["email"] == "c@example.com")

    task = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "task", "title": "联调", "parent_id": lane["id"]},
        headers=auth,
    )
    task_id = task.json()["id"]
    await client.patch(f"/nodes/{task_id}", json={"assignee_id": owner["user_id"]}, headers=auth)

    commented = await client.post(
        f"/nodes/{task_id}/comments", json={"body": "进度怎么样？"}, headers=auth
    )
    assert commented.status_code == 201, commented.text

    login = await client.post(
        "/auth/login", json={"email": "c@example.com", "password": "secret123"}
    )
    headers_c = {"Authorization": f"Bearer {login.json()['access_token']}"}
    inbox = (await client.get("/notifications", headers=headers_c)).json()
    kinds = [item["kind"] for item in inbox]
    # 指派时先有一条 assign，评论后再补一条 comment
    assert kinds.count("assign") == 1
    assert kinds.count("comment") == 1

    page = await client.post(
        f"/projects/{project_id}/pages", json={"kind": "doc", "title": "纪要"}, headers=auth
    )
    page_comment = await client.post(
        f"/pages/{page.json()['id']}/comments", json={"body": "页面级评论"}, headers=auth
    )
    assert page_comment.status_code == 201
    listed = await client.get(f"/pages/{page.json()['id']}/comments", headers=auth)
    assert len(listed.json()) == 1


async def test_viewer_cannot_comment_but_can_read(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    await add_member(client, auth, project_id, "d@example.com", role="viewer")
    await client.post(f"/nodes/{lane['id']}/comments", json={"body": "先留一条"}, headers=auth)

    login = await client.post(
        "/auth/login", json={"email": "d@example.com", "password": "secret123"}
    )
    headers_d = {"Authorization": f"Bearer {login.json()['access_token']}"}
    listed = await client.get(f"/nodes/{lane['id']}/comments", headers=headers_d)
    assert listed.status_code == 200
    denied = await client.post(
        f"/nodes/{lane['id']}/comments", json={"body": "我也要说"}, headers=headers_d
    )
    assert denied.status_code == 403


async def test_mention_must_be_member(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    outsider = await register(client, "e@example.com", "路人")
    me = await client.get("/auth/me", headers=outsider)
    bad = await client.post(
        f"/nodes/{lane['id']}/comments",
        json={"body": "@路人", "mention_user_ids": [me.json()["id"]]},
        headers=auth,
    )
    assert bad.status_code == 422


async def test_workbench_lists_my_tasks(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    me = await client.get("/auth/me", headers=auth)
    my_id = me.json()["id"]

    overdue = await client.post(
        f"/projects/{project_id}/nodes",
        json={
            "node_type": "task",
            "title": "已经逾期",
            "parent_id": lane["id"],
            "start_date": "2026-01-01",
            "end_date": "2026-01-02",
            "assignee_id": my_id,
        },
        headers=auth,
    )
    assert overdue.status_code == 201, overdue.text

    board = await client.get("/me/workbench", headers=auth)
    assert board.status_code == 200, board.text
    payload = board.json()
    assert len(payload["items"]) == 1
    assert payload["overdue"] == 1
    assert payload["items"][0]["lane_title"] == "需求"
    assert payload["items"][0]["project_name"] == "协作测试"


async def test_optimistic_conflict_returns_409(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    version = graph["graph_version"]

    ok = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "task", "title": "A", "parent_id": lane["id"]},
        headers={**auth, "X-PFB-Base-Version": str(version)},
    )
    assert ok.status_code == 201, ok.text

    stale = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "task", "title": "B", "parent_id": lane["id"]},
        headers={**auth, "X-PFB-Base-Version": str(version)},
    )
    assert stale.status_code == 409, stale.text
    assert stale.json()["details"]["graph_version"] > version

    # 不带版本头的老客户端继续可用
    legacy = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "task", "title": "C", "parent_id": lane["id"]},
        headers=auth,
    )
    assert legacy.status_code == 201


async def test_assignment_notifies_assignee(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    await add_member(client, auth, project_id, "f@example.com")
    members = (await client.get(f"/projects/{project_id}/members", headers=auth)).json()
    target = next(m for m in members if m["email"] == "f@example.com")

    task = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "task", "title": "压测方案", "parent_id": lane["id"]},
        headers=auth,
    )
    task_id = task.json()["id"]
    assigned = await client.patch(
        f"/nodes/{task_id}", json={"assignee_id": target["user_id"]}, headers=auth
    )
    assert assigned.status_code == 200, assigned.text

    login = await client.post(
        "/auth/login", json={"email": "f@example.com", "password": "secret123"}
    )
    headers_f = {"Authorization": f"Bearer {login.json()['access_token']}"}
    inbox = (await client.get("/notifications", headers=headers_f)).json()
    assert len(inbox) == 1
    assert inbox[0]["kind"] == "assign"
    assert "压测方案" in inbox[0]["title"]

    # 自己指派给自己不该产生通知
    me = (await client.get("/auth/me", headers=auth)).json()
    await client.patch(f"/nodes/{task_id}", json={"assignee_id": me["id"]}, headers=auth)
    mine = (await client.get("/notifications", headers=auth)).json()
    assert mine == []
