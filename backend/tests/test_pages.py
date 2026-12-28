import pytest

from tests.conftest import register

pytestmark = pytest.mark.anyio


async def create_project(client, headers):
    response = await client.post(
        "/projects",
        json={
            "name": "工作表测试",
            "start_date": "2026-01-05",
            "end_date": "2026-03-31",
            "template_lanes": ["需求"],
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["project"]["id"]


async def test_board_page_is_created_with_project(client, auth):
    project_id = await create_project(client, auth)
    listed = await client.get(f"/projects/{project_id}/pages", headers=auth)
    assert listed.status_code == 200, listed.text
    pages = listed.json()
    assert len(pages) == 1
    assert pages[0]["kind"] == "board"
    assert pages[0]["title"] == "看板"
    assert pages[0]["sort_key"] == 0


async def test_create_rename_reorder_delete_pages(client, auth):
    project_id = await create_project(client, auth)

    doc = await client.post(
        f"/projects/{project_id}/pages", json={"kind": "doc", "title": "会议纪要"}, headers=auth
    )
    assert doc.status_code == 201, doc.text
    sheet = await client.post(
        f"/projects/{project_id}/pages", json={"kind": "sheet", "title": "排期表"}, headers=auth
    )
    assert sheet.status_code == 201
    doc_id, sheet_id = doc.json()["id"], sheet.json()["id"]
    assert doc.json()["sort_key"] < sheet.json()["sort_key"]

    renamed = await client.patch(f"/pages/{doc_id}", json={"title": "需求评审纪要"}, headers=auth)
    assert renamed.status_code == 200
    assert renamed.json()["title"] == "需求评审纪要"

    reordered = await client.post(
        f"/projects/{project_id}/pages/reorder",
        json={"page_ids": [sheet_id, doc_id]},
        headers=auth,
    )
    assert reordered.status_code == 200, reordered.text
    kinds = [p["kind"] for p in reordered.json()]
    assert kinds == ["board", "sheet", "doc"]

    deleted = await client.delete(f"/pages/{doc_id}", headers=auth)
    assert deleted.status_code == 204
    rest = await client.get(f"/projects/{project_id}/pages", headers=auth)
    assert [p["kind"] for p in rest.json()] == ["board", "sheet"]


async def test_board_page_cannot_be_renamed_or_deleted(client, auth):
    project_id = await create_project(client, auth)
    board = (await client.get(f"/projects/{project_id}/pages", headers=auth)).json()[0]

    patched = await client.patch(f"/pages/{board['id']}", json={"title": "改名"}, headers=auth)
    assert patched.status_code == 403

    removed = await client.delete(f"/pages/{board['id']}", headers=auth)
    assert removed.status_code == 403

    extra = await client.post(
        f"/projects/{project_id}/pages", json={"kind": "board", "title": "第二个看板"}, headers=auth
    )
    assert extra.status_code == 422


async def test_page_content_round_trip(client, auth):
    project_id = await create_project(client, auth)
    created = await client.post(
        f"/projects/{project_id}/pages", json={"kind": "doc", "title": "纪要"}, headers=auth
    )
    page_id = created.json()["id"]
    assert created.json()["content"] == {}

    content = {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "你好"}]}]}
    saved = await client.patch(f"/pages/{page_id}", json={"content": content}, headers=auth)
    assert saved.status_code == 200, saved.text

    fetched = await client.get(f"/pages/{page_id}", headers=auth)
    assert fetched.json()["content"] == content


async def test_viewer_cannot_create_pages(client, auth):
    project_id = await create_project(client, auth)
    viewer = await register(client, "viewer@example.com", "只读成员")
    added = await client.post(
        f"/projects/{project_id}/members",
        json={"email": "viewer@example.com", "role": "viewer"},
        headers=auth,
    )
    assert added.status_code in (200, 201), added.text

    listed = await client.get(f"/projects/{project_id}/pages", headers=viewer)
    assert listed.status_code == 200

    denied = await client.post(
        f"/projects/{project_id}/pages", json={"kind": "doc", "title": "偷偷加"}, headers=viewer
    )
    assert denied.status_code == 403


async def test_share_exposes_pages_read_only(client, auth):
    project_id = await create_project(client, auth)
    doc = await client.post(
        f"/projects/{project_id}/pages", json={"kind": "doc", "title": "对外周报"}, headers=auth
    )
    doc_id = doc.json()["id"]
    await client.patch(
        f"/pages/{doc_id}",
        json={"content": {"type": "doc", "content": [{"type": "paragraph"}]}},
        headers=auth,
    )

    link = await client.post(
        f"/projects/{project_id}/share-links", json={"expires_in_days": 3}, headers=auth
    )
    token = link.json()["token"]

    pages = await client.get(f"/share/{token}/pages")
    assert pages.status_code == 200, pages.text
    assert [p["kind"] for p in pages.json()] == ["board", "doc"]

    detail = await client.get(f"/share/{token}/pages/{doc_id}")
    assert detail.status_code == 200
    assert detail.json()["title"] == "对外周报"

    # 分享 token 只能读到本项目的页面
    other_project = await create_project(client, auth)
    other_doc = await client.post(
        f"/projects/{other_project}/pages", json={"kind": "doc", "title": "别的项目"}, headers=auth
    )
    forbidden = await client.get(f"/share/{token}/pages/{other_doc.json()['id']}")
    assert forbidden.status_code == 404
