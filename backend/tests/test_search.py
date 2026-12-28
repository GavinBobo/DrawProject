import pytest

pytestmark = pytest.mark.anyio


async def make_project(client, headers, name="搜索测试"):
    response = await client.post(
        "/projects",
        json={
            "name": name,
            "start_date": "2026-01-05",
            "end_date": "2026-03-31",
            "template_lanes": ["需求"],
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


async def test_search_hits_nodes_and_pages(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")

    task = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "task", "title": "门户联调", "parent_id": lane["id"]},
        headers=auth,
    )
    assert task.status_code == 201

    doc = await client.post(
        f"/projects/{project_id}/pages", json={"kind": "doc", "title": "联调纪要"}, headers=auth
    )
    page_id = doc.json()["id"]
    await client.patch(
        f"/pages/{page_id}",
        json={
            "content": {
                "type": "doc",
                "content": [
                    {
                        "type": "paragraph",
                        "content": [{"type": "text", "text": "联调环境和账号已经准备好"}],
                    }
                ],
            }
        },
        headers=auth,
    )

    result = await client.get("/search", params={"q": "联调"}, headers=auth)
    assert result.status_code == 200, result.text
    data = result.json()
    assert any(hit["title"] == "门户联调" for hit in data["nodes"])
    assert any(hit["title"] == "联调纪要" for hit in data["pages"])
    assert "联调环境" in data["pages"][0]["snippet"]


async def test_search_matches_doc_body_only(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    page = await client.post(
        f"/projects/{project_id}/pages", json={"kind": "doc", "title": "随手记"}, headers=auth
    )
    await client.patch(
        f"/pages/{page.json()['id']}",
        json={
            "content": {
                "type": "doc",
                "content": [
                    {"type": "paragraph", "content": [{"type": "text", "text": "压测方案周四评审"}]}
                ],
            }
        },
        headers=auth,
    )
    result = await client.get("/search", params={"q": "压测"}, headers=auth)
    assert result.status_code == 200
    pages = result.json()["pages"]
    assert len(pages) == 1
    assert pages[0]["title"] == "随手记"
    assert "压测" in pages[0]["snippet"]


async def test_search_only_returns_my_projects(client, auth):
    graph = await make_project(client, auth, name="别人的项目")
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "task", "title": "机密任务", "parent_id": lane["id"]},
        headers=auth,
    )

    # 另一个用户看不到
    from tests.conftest import register

    other = await register(client, "stranger@example.com", "路人")
    result = await client.get("/search", params={"q": "机密"}, headers=other)
    assert result.status_code == 200
    assert result.json()["nodes"] == []


async def test_search_requires_query(client, auth):
    empty = await client.get("/search", params={"q": ""}, headers=auth)
    assert empty.status_code == 422
