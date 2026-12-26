import pytest

from tests.conftest import register

pytestmark = pytest.mark.anyio


async def test_attachment_lifecycle(client, auth):
    project = (
        await client.post(
            "/projects",
            json={"name": "附件项目", "start_date": "2026-01-05", "end_date": "2026-03-31"},
            headers=auth,
        )
    ).json()
    project_id = project["project"]["id"]
    lane = next(n for n in project["nodes"] if n["node_type"] == "lane")
    task = (
        await client.post(
            f"/projects/{project_id}/nodes",
            json={"node_type": "task", "title": "附件任务", "parent_id": lane["id"]},
            headers=auth,
        )
    ).json()

    upload = await client.post(
        f"/nodes/{task['id']}/attachments",
        files={"file": ("说明.txt", "hello".encode(), "text/plain")},
        headers=auth,
    )
    assert upload.status_code == 201, upload.text
    body = upload.json()
    assert body["filename"] == "说明.txt"
    assert body["size"] == 5
    assert body["uploaded_by_name"] == "项目负责人"

    listed = await client.get(f"/nodes/{task['id']}/attachments", headers=auth)
    assert listed.status_code == 200
    assert [item["id"] for item in listed.json()] == [body["id"]]

    download = await client.get(f"/attachments/{body['id']}", headers=auth)
    assert download.status_code == 200
    assert download.content == b"hello"
    assert "attachment" in download.headers["content-disposition"]

    viewer = await register(client, "viewer@example.com", "访客")
    await client.post(
        f"/projects/{project_id}/members",
        json={"email": "viewer@example.com", "role": "viewer"},
        headers=auth,
    )
    denied = await client.delete(f"/attachments/{body['id']}", headers=viewer)
    assert denied.status_code == 403

    deleted = await client.delete(f"/attachments/{body['id']}", headers=auth)
    assert deleted.status_code == 204
    after = await client.get(f"/nodes/{task['id']}/attachments", headers=auth)
    assert after.json() == []


async def test_attachment_rejects_empty_and_oversized(client, auth):
    project = (
        await client.post(
            "/projects",
            json={"name": "附件校验", "start_date": "2026-01-05", "end_date": "2026-03-31"},
            headers=auth,
        )
    ).json()
    project_id = project["project"]["id"]
    lane = next(n for n in project["nodes"] if n["node_type"] == "lane")
    task = (
        await client.post(
            f"/projects/{project_id}/nodes",
            json={"node_type": "task", "title": "校验任务", "parent_id": lane["id"]},
            headers=auth,
        )
    ).json()

    empty = await client.post(
        f"/nodes/{task['id']}/attachments",
        files={"file": ("empty.txt", b"", "text/plain")},
        headers=auth,
    )
    assert empty.status_code == 422

    big = await client.post(
        f"/nodes/{task['id']}/attachments",
        files={"file": ("big.bin", b"x" * (20 * 1024 * 1024 + 1), "application/octet-stream")},
        headers=auth,
    )
    assert big.status_code == 413
