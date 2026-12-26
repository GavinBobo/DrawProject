import pytest

from tests.conftest import register

pytestmark = pytest.mark.anyio


async def create_project(client, headers, **overrides):
    payload = {
        "name": "系统上线",
        "description": "端到端测试项目",
        "start_date": "2026-01-05",
        "end_date": "2026-03-31",
        **overrides,
    }
    response = await client.post("/projects", json=payload, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


async def test_auth_register_login_me(client):
    headers = await register(client, "a@example.com", "甲")
    me = await client.get("/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["email"] == "a@example.com"

    bad = await client.post("/auth/login", json={"email": "a@example.com", "password": "nope"})
    assert bad.status_code == 401

    ok = await client.post("/auth/login", json={"email": "a@example.com", "password": "secret123"})
    assert ok.status_code == 200
    assert ok.json()["token_type"] == "bearer"


async def test_project_scaffold(client, auth):
    graph = await create_project(client, auth)
    nodes = graph["nodes"]
    assert graph["graph_version"] >= 1
    milestones = [n for n in nodes if n["node_type"] == "milestone"]
    lanes = [n for n in nodes if n["node_type"] == "lane"]
    assert len(milestones) == 2
    assert {m["meta"]["role"] for m in milestones} == {"start", "end"}
    assert len(lanes) == 1
    assert len(graph["edges"]) == 2  # 立项->列, 列->结束
    assert graph["project"]["role"] == "owner"


async def test_lane_nesting_and_depth_limit(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")

    l2 = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "lane", "title": "L2 子列", "parent_id": lane["id"]},
        headers=auth,
    )
    assert l2.status_code == 201
    assert l2.json()["depth"] == 2

    current = l2.json()
    for expected in (3, 4, 5):
        resp = await client.post(
            f"/projects/{project_id}/nodes",
            json={"node_type": "lane", "title": f"L{expected}", "parent_id": current["id"]},
            headers=auth,
        )
        assert resp.status_code == 201, resp.text
        current = resp.json()
        assert current["depth"] == expected

    too_deep = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "lane", "title": "L6", "parent_id": current["id"]},
        headers=auth,
    )
    assert too_deep.status_code == 422
    assert too_deep.json()["code"] == "DEPTH_LIMIT_EXCEEDED"

    task_without_lane = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "task", "title": "游离任务"},
        headers=auth,
    )
    assert task_without_lane.status_code == 422


async def test_task_create_move_and_reorder(client, auth):
    graph = await create_project(client, auth, template_lanes=["需求", "设计"])
    project_id = graph["project"]["id"]
    lanes = sorted([n for n in graph["nodes"] if n["node_type"] == "lane"], key=lambda n: n["sort_key"])
    assert [lane["title"] for lane in lanes] == ["需求", "设计"]

    created = []
    for title in ("任务A", "任务B", "任务C"):
        resp = await client.post(
            f"/projects/{project_id}/nodes",
            json={"node_type": "task", "title": title, "parent_id": lanes[0]["id"]},
            headers=auth,
        )
        assert resp.status_code == 201, resp.text
        created.append(resp.json())

    assert [t["sort_key"] for t in created] == sorted(t["sort_key"] for t in created)

    moved = await client.patch(
        f"/nodes/{created[2]['id']}/move",
        json={"parent_id": lanes[1]["id"], "index": 0},
        headers=auth,
    )
    assert moved.status_code == 200
    assert moved.json()["parent_id"] == lanes[1]["id"]
    assert moved.json()["depth"] == 2

    graph2 = await client.get(f"/projects/{project_id}/graph", headers=auth)
    tasks_in_lane2 = [n for n in graph2.json()["nodes"] if n["parent_id"] == lanes[1]["id"]]
    assert [t["title"] for t in tasks_in_lane2] == ["任务C"]


async def test_cycle_detection_and_edge_types(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    lane_a = next(n for n in graph["nodes"] if n["node_type"] == "lane")

    lane_b = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "lane", "title": "设计", "parent_id": None},
        headers=auth,
    )
    assert lane_b.status_code == 201
    lane_b = lane_b.json()

    flow = await client.post(
        f"/projects/{project_id}/edges",
        json={"source_id": lane_a["id"], "target_id": lane_b["id"], "edge_type": "flow"},
        headers=auth,
    )
    assert flow.status_code == 201

    cycle = await client.post(
        f"/projects/{project_id}/edges",
        json={"source_id": lane_b["id"], "target_id": lane_a["id"], "edge_type": "flow"},
        headers=auth,
    )
    assert cycle.status_code == 409
    assert cycle.json()["code"] == "CYCLE_DETECTED"
    assert cycle.json()["details"]["cycle_node_ids"]

    ownership = await client.post(
        f"/projects/{project_id}/edges",
        json={"source_id": lane_b["id"], "target_id": lane_a["id"], "edge_type": "ownership"},
        headers=auth,
    )
    assert ownership.status_code == 201, "归属线不参与成环校验"

    duplicate = await client.post(
        f"/projects/{project_id}/edges",
        json={"source_id": lane_a["id"], "target_id": lane_b["id"], "edge_type": "flow"},
        headers=auth,
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["code"] == "DUPLICATE_EDGE"


async def test_end_milestone_cannot_start_edge(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    end = next(n for n in graph["nodes"] if n["meta"]["role"] == "end")
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    resp = await client.post(
        f"/projects/{project_id}/edges",
        json={"source_id": end["id"], "target_id": lane["id"], "edge_type": "flow"},
        headers=auth,
    )
    assert resp.status_code == 422
    assert resp.json()["code"] == "INVALID_EDGE_ENDPOINT"


async def test_delete_and_restore_lane(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    task = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "task", "title": "将被级联删除", "parent_id": lane["id"]},
        headers=auth,
    )
    task = task.json()

    milestone = next(n for n in graph["nodes"] if n["meta"]["role"] == "start")
    blocked = await client.delete(f"/nodes/{milestone['id']}", headers=auth)
    assert blocked.status_code == 422

    removed = await client.delete(f"/nodes/{lane['id']}", headers=auth)
    assert removed.status_code == 200
    assert removed.json()["removed_edges"] >= 1

    after = await client.get(f"/projects/{project_id}/graph", headers=auth)
    assert all(n["id"] != task["id"] for n in after.json()["nodes"])

    restored = await client.post(
        f"/projects/{project_id}/batch",
        json={"ops": [{"op": "node.restore", "node_id": lane["id"]}]},
        headers=auth,
    )
    assert restored.status_code == 200
    after_restore = await client.get(f"/projects/{project_id}/graph", headers=auth)
    assert any(n["id"] == task["id"] for n in after_restore.json()["nodes"])


async def test_batch_ops_atomic(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    node_id = "8a1b0d9e-0000-4000-8000-000000000001"

    resp = await client.post(
        f"/projects/{project_id}/batch",
        json={
            "ops": [
                {
                    "op": "node.create",
                    "node": {
                        "id": node_id,
                        "node_type": "task",
                        "title": "批量任务",
                        "parent_id": lane["id"],
                        "start_date": "2026-01-10",
                        "end_date": "2026-01-20",
                    },
                },
                {"op": "node.update", "node_id": node_id, "patch": {"status": "doing"}},
            ]
        },
        headers=auth,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["applied"] == 2

    graph2 = await client.get(f"/projects/{project_id}/graph", headers=auth)
    task = next(n for n in graph2.json()["nodes"] if n["id"] == node_id)
    assert task["status"] == "doing"

    failing = await client.post(
        f"/projects/{project_id}/batch",
        json={
            "ops": [
                {"op": "node.update", "node_id": node_id, "patch": {"title": "不该生效"}},
                {"op": "nope"},
            ]
        },
        headers=auth,
    )
    assert failing.status_code == 422
    graph3 = await client.get(f"/projects/{project_id}/graph", headers=auth)
    task3 = next(n for n in graph3.json()["nodes"] if n["id"] == node_id)
    assert task3["title"] == "批量任务", "批量操作必须整体回滚"


async def test_timeline_buckets_and_unscheduled(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")

    await client.post(
        f"/projects/{project_id}/nodes",
        json={
            "node_type": "task",
            "title": "排期任务",
            "parent_id": lane["id"],
            "start_date": "2026-01-10",
            "end_date": "2026-02-05",
            "status": "done",
        },
        headers=auth,
    )
    await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "task", "title": "未排期任务", "parent_id": lane["id"]},
        headers=auth,
    )

    for granularity in ("year", "month", "week", "day"):
        resp = await client.get(
            f"/projects/{project_id}/timeline", params={"granularity": granularity}, headers=auth
        )
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert data["granularity"] == granularity
        assert data["buckets"], granularity
        assert data["unscheduled"] == 1

    month = await client.get(
        f"/projects/{project_id}/timeline",
        params={"granularity": "month", "from": "2026-01-01", "to": "2026-03-31"},
        headers=auth,
    )
    data = month.json()
    assert len(data["buckets"]) == 3
    first = data["buckets"][0]
    assert first["total"] >= 1
    assert first["done"] >= 1
    assert any(item["lane_title"] for item in data["items"])

    days = await client.get(
        f"/projects/{project_id}/timeline",
        params={"granularity": "day", "from": "2026-01-01", "to": "2026-01-05"},
        headers=auth,
    )
    day_data = days.json()
    assert len(day_data["buckets"]) == 5
    assert day_data["buckets"][0]["start"] == "2026-01-01"
    assert day_data["buckets"][0]["end"] == "2026-01-01"
    assert day_data["buckets"][-1]["label"] == "1/5"


async def test_main_path_auto(client, auth):
    graph = await create_project(client, auth, template_lanes=["需求", "设计", "开发"])
    project_id = graph["project"]["id"]

    resp = await client.post(f"/projects/{project_id}/main-paths/auto", headers=auth)
    assert resp.status_code == 201, resp.text
    path = resp.json()
    assert path["is_auto"] is True
    assert len(path["node_ids"]) == 5  # 立项 + 3 列 + 结束

    listed = await client.get(f"/projects/{project_id}/main-paths", headers=auth)
    assert len(listed.json()) == 1

    again = await client.post(f"/projects/{project_id}/main-paths/auto", headers=auth)
    assert again.status_code == 201
    listed2 = await client.get(f"/projects/{project_id}/main-paths", headers=auth)
    assert len(listed2.json()) == 1, "自动主线应替换而非累积"

    deleted = await client.delete(f"/main-paths/{again.json()['id']}", headers=auth)
    assert deleted.status_code == 204


async def test_permissions_for_viewer_and_outsider(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")

    viewer_headers = await register(client, "viewer@example.com", "只读用户")
    outsider_headers = await register(client, "outsider@example.com", "外人")

    outsider = await client.get(f"/projects/{project_id}/graph", headers=outsider_headers)
    assert outsider.status_code == 403

    added = await client.post(
        f"/projects/{project_id}/members",
        json={"email": "viewer@example.com", "role": "viewer"},
        headers=auth,
    )
    assert added.status_code == 201

    read = await client.get(f"/projects/{project_id}/graph", headers=viewer_headers)
    assert read.status_code == 200

    write = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "task", "title": " Viewer 不该能建", "parent_id": lane["id"]},
        headers=viewer_headers,
    )
    assert write.status_code == 403


async def test_activities_logged(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    created = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "task", "title": "审计任务", "parent_id": lane["id"]},
        headers=auth,
    )
    node_id = created.json()["id"]
    await client.patch(f"/nodes/{node_id}", json={"status": "done"}, headers=auth)

    resp = await client.get(f"/projects/{project_id}/activities", headers=auth)
    assert resp.status_code == 200
    actions = [(a["entity_type"], a["action"]) for a in resp.json()]
    assert ("node", "create") in actions
    assert ("node", "update") in actions


async def test_node_meta_patch_persists(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")

    resp = await client.patch(
        f"/nodes/{lane['id']}", json={"meta": {"collapsed": True}}, headers=auth
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["meta"]["collapsed"] is True

    after = await client.get(f"/projects/{project_id}/graph", headers=auth)
    stored = next(n for n in after.json()["nodes"] if n["id"] == lane["id"])
    assert stored["meta"]["collapsed"] is True

    activities = await client.get(f"/projects/{project_id}/activities", headers=auth)
    assert any(a["action"] == "update" and a["entity_id"] == lane["id"] for a in activities.json())


async def test_project_update_and_archive(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]

    patched = await client.patch(
        f"/projects/{project_id}",
        json={"name": "改名后的项目", "end_date": "2026-05-31"},
        headers=auth,
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["name"] == "改名后的项目"
    assert patched.json()["end_date"] == "2026-05-31"

    archived = await client.post(f"/projects/{project_id}/archive?archived=true", headers=auth)
    assert archived.status_code == 200
    assert archived.json()["archived_at"] is not None

    blocked = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "lane", "title": "归档后不能新建"},
        headers=auth,
    )
    assert blocked.status_code == 409
    assert blocked.json()["code"] == "PROJECT_ARCHIVED"


async def test_project_soft_delete(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]

    listed = await client.get("/projects", headers=auth)
    assert any(p["id"] == project_id for p in listed.json())

    deleted = await client.delete(f"/projects/{project_id}", headers=auth)
    assert deleted.status_code == 204

    after = await client.get("/projects", headers=auth)
    assert all(p["id"] != project_id for p in after.json()), "删除后不再出现在列表"

    gone = await client.get(f"/projects/{project_id}/graph", headers=auth)
    assert gone.status_code == 404

    # 非项目成员不能删除
    other = await create_project(client, auth)
    outsider = await register(client, "delete-outsider@example.com", "外人")
    blocked = await client.delete(f"/projects/{other['project']['id']}", headers=outsider)
    assert blocked.status_code == 403


async def test_archived_project_can_be_unarchived_and_deleted(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]

    archived = await client.post(f"/projects/{project_id}/archive?archived=true", headers=auth)
    assert archived.status_code == 200

    # 归档后写内容仍然被拦
    blocked = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "lane", "title": "不该成功"},
        headers=auth,
    )
    assert blocked.status_code == 409

    # 但「取消归档」必须可用
    restored = await client.post(f"/projects/{project_id}/archive?archived=false", headers=auth)
    assert restored.status_code == 200, restored.text
    assert restored.json()["archived_at"] is None

    # 归档状态下也允许删除
    await client.post(f"/projects/{project_id}/archive?archived=true", headers=auth)
    deleted = await client.delete(f"/projects/{project_id}", headers=auth)
    assert deleted.status_code == 204, deleted.text


async def test_project_date_order_is_validated(client, auth):
    # 创建时倒序
    bad_create = await client.post(
        "/projects",
        json={"name": "倒序项目", "start_date": "2026-06-01", "end_date": "2026-01-01"},
        headers=auth,
    )
    assert bad_create.status_code == 422
    assert bad_create.json()["code"] == "VALIDATION_ERROR"

    # 更新时同时给出倒序
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    bad_update = await client.patch(
        f"/projects/{project_id}",
        json={"start_date": "2026-05-01", "end_date": "2026-02-01"},
        headers=auth,
    )
    assert bad_update.status_code == 422, bad_update.text

    # 只改结束日期，却早于已有的开始日期
    only_end = await client.patch(
        f"/projects/{project_id}", json={"end_date": "2025-12-31"}, headers=auth
    )
    assert only_end.status_code == 422

    # 数据没有被写坏
    after = await client.get(f"/projects/{project_id}", headers=auth)
    assert after.json()["start_date"] == "2026-01-05"
    assert after.json()["end_date"] == "2026-03-31"


async def test_bulk_update_several_nodes(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    ids = []
    for title in ("批量一", "批量二", "批量三"):
        created = await client.post(
            f"/projects/{project_id}/nodes",
            json={"node_type": "task", "title": title, "parent_id": lane["id"]},
            headers=auth,
        )
        ids.append(created.json()["id"])

    resp = await client.post(
        f"/projects/{project_id}/batch",
        json={
            "ops": [
                {"op": "node.update", "node_id": nid, "patch": {"status": "done"}}
                for nid in ids
            ]
        },
        headers=auth,
    )
    assert resp.status_code == 200
    assert resp.json()["applied"] == 3

    after = await client.get(f"/projects/{project_id}/graph", headers=auth)
    states = {n["id"]: n["status"] for n in after.json()["nodes"]}
    assert all(states[nid] == "done" for nid in ids)

    # undo the batch the same way the UI does
    undo = await client.post(
        f"/projects/{project_id}/batch",
        json={
            "ops": [
                {"op": "node.update", "node_id": nid, "patch": {"status": "todo"}} for nid in ids
            ]
        },
        headers=auth,
    )
    assert undo.status_code == 200
    final = await client.get(f"/projects/{project_id}/graph", headers=auth)
    states = {n["id"]: n["status"] for n in final.json()["nodes"]}
    assert all(states[nid] == "todo" for nid in ids)


async def test_task_can_nest_under_task(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")

    parent = (
        await client.post(
            f"/projects/{project_id}/nodes",
            json={"node_type": "task", "title": "父任务", "parent_id": lane["id"]},
            headers=auth,
        )
    ).json()
    child = (
        await client.post(
            f"/projects/{project_id}/nodes",
            json={"node_type": "task", "title": "子任务", "parent_id": lane["id"]},
            headers=auth,
        )
    ).json()

    nested = await client.patch(
        f"/nodes/{child['id']}/move",
        json={"parent_id": parent["id"], "index": 0},
        headers=auth,
    )
    assert nested.status_code == 200, nested.text
    assert nested.json()["parent_id"] == parent["id"]
    assert nested.json()["depth"] == parent["depth"] + 1

    # 不能把父任务挂到自己的子孙下面
    loop = await client.patch(
        f"/nodes/{parent['id']}/move",
        json={"parent_id": child["id"], "index": 0},
        headers=auth,
    )
    assert loop.status_code == 422

    # 子任务可以再提升回列
    lifted = await client.patch(
        f"/nodes/{child['id']}/move",
        json={"parent_id": lane["id"], "index": 1},
        headers=auth,
    )
    assert lifted.status_code == 200
    assert lifted.json()["parent_id"] == lane["id"]
    assert lifted.json()["depth"] == 2


async def test_nested_task_depth_limit(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")

    current = lane
    for level in (2, 3, 4, 5):  # lane=L1 → 任务 L2 → 子任务 L3 → L4 → L5
        created = await client.post(
            f"/projects/{project_id}/nodes",
            json={"node_type": "task", "title": f"L{level}", "parent_id": current["id"]},
            headers=auth,
        )
        assert created.status_code == 201, created.text
        current = created.json()
        assert current["depth"] == level

    too_deep = await client.post(
        f"/projects/{project_id}/nodes",
        json={"node_type": "task", "title": "L6", "parent_id": current["id"]},
        headers=auth,
    )
    assert too_deep.status_code == 422
    assert too_deep.json()["code"] == "DEPTH_LIMIT_EXCEEDED"


async def test_share_link_read_only_access(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]

    created = await client.post(
        f"/projects/{project_id}/share-links", json={"expires_in_days": 7}, headers=auth
    )
    assert created.status_code == 201, created.text
    token = created.json()["token"]
    assert created.json()["url_path"] == f"/share/{token}"

    listed = await client.get(f"/projects/{project_id}/share-links", headers=auth)
    assert len(listed.json()) == 1

    # 匿名访问（不带任何 Authorization 头）
    anon = await client.get(f"/share/{token}/graph")
    assert anon.status_code == 200, anon.text
    payload = anon.json()
    assert payload["read_only"] is True
    assert payload["project"]["role"] == "viewer"
    assert len(payload["nodes"]) == 3

    timeline = await client.get(f"/share/{token}/timeline", params={"granularity": "month"})
    assert timeline.status_code == 200
    assert timeline.json()["granularity"] == "month"

    # 吊销后立即失效
    revoked = await client.delete(f"/share-links/{created.json()['id']}", headers=auth)
    assert revoked.status_code == 204
    gone = await client.get(f"/share/{token}/graph")
    assert gone.status_code == 404


async def test_share_link_requires_membership(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    outsider = await register(client, "share-outsider@example.com", "外人")

    blocked = await client.post(
        f"/projects/{project_id}/share-links", json={"expires_in_days": 7}, headers=outsider
    )
    assert blocked.status_code == 403

    created = await client.post(
        f"/projects/{project_id}/share-links", json={"expires_in_days": 7}, headers=auth
    )
    token = created.json()["token"]
    stranger_revoke = await client.delete(
        f"/share-links/{created.json()['id']}", headers=outsider
    )
    assert stranger_revoke.status_code == 403
    still_valid = await client.get(f"/share/{token}/graph")
    assert still_valid.status_code == 200


async def test_share_link_expires(client, auth):
    from datetime import UTC, datetime, timedelta

    from app.db import SessionLocal
    from app.models import ShareLink
    from sqlalchemy import update

    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    created = await client.post(
        f"/projects/{project_id}/share-links", json={"expires_in_days": 1}, headers=auth
    )
    link_id = created.json()["id"]
    token = created.json()["token"]

    # 模拟时间流逝：把过期时间改到过去
    async with SessionLocal() as session:
        await session.execute(
            update(ShareLink)
            .where(ShareLink.id == link_id)
            .values(expires_at=datetime.now(UTC) - timedelta(minutes=1))
        )
        await session.commit()

    expired = await client.get(f"/share/{token}/graph")
    assert expired.status_code == 410
    assert expired.json()["code"] == "SHARE_EXPIRED"

    expired_timeline = await client.get(f"/share/{token}/timeline")
    assert expired_timeline.status_code == 410


async def test_import_rejects_too_deep_and_rolls_back(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    before = len(graph["nodes"])

    # 列 L1 → 任务 L2 → 子任务 L3 … 一直到 L6，超过上限
    content = "## 深列\n- L2\n  - L3\n    - L4\n      - L5\n        - L6\n"
    resp = await client.post(
        f"/projects/{project_id}/import", json={"format": "md", "content": content}, headers=auth
    )
    assert resp.status_code == 422
    assert resp.json()["code"] == "DEPTH_LIMIT_EXCEEDED"

    after = await client.get(f"/projects/{project_id}/graph", headers=auth)
    assert len(after.json()["nodes"]) == before, "导入失败必须整体回滚，不能留下半个列"


async def test_export_markdown_and_csv(client, auth):
    graph = await create_project(client, auth, template_lanes=["需求", "开发"])
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["title"] == "需求")
    await client.post(
        f"/projects/{project_id}/nodes",
        json={
            "node_type": "task",
            "title": "写需求文档",
            "parent_id": lane["id"],
            "start_date": "2026-02-01",
            "end_date": "2026-02-10",
            "status": "doing",
        },
        headers=auth,
    )

    md = await client.get(f"/projects/{project_id}/export", params={"format": "md"}, headers=auth)
    assert md.status_code == 200
    text = md.content.decode("utf-8")
    assert "## 需求" in text
    assert "- 写需求文档 | 进行中 | 2026-02-01 ~ 2026-02-10" in text
    assert "attachment" in md.headers["content-disposition"]

    csv_resp = await client.get(
        f"/projects/{project_id}/export", params={"format": "csv"}, headers=auth
    )
    csv_text = csv_resp.content.decode("utf-8")
    assert csv_text.startswith("\ufeff项目,列,任务")
    assert "写需求文档" in csv_text

    as_json = await client.get(
        f"/projects/{project_id}/export", params={"format": "json"}, headers=auth
    )
    payload = as_json.json()
    assert payload["project"]["name"] == "系统上线"
    assert len(payload["nodes"]) == len(graph["nodes"]) + 1
    assert len(payload["edges"]) == 3  # 立项→需求→开发→结束


async def test_import_markdown_creates_tree(client, auth):
    graph = await create_project(client, auth)
    project_id = graph["project"]["id"]
    before = len(graph["nodes"])

    content = """# 导入测试

## 需求
- 需求调研 | 已完成 | 2026-03-01 ~ 2026-03-05
  - 访谈提纲 | 进行中
- 需求评审 | 未开始
## 开发
- 接口开发
"""
    resp = await client.post(
        f"/projects/{project_id}/import", json={"format": "md", "content": content}, headers=auth
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["lanes"] == 2
    assert resp.json()["tasks"] == 4

    after = await client.get(f"/projects/{project_id}/graph", headers=auth)
    nodes = after.json()["nodes"]
    assert len(nodes) == before + 6

    by_title = {n["title"]: n for n in nodes}
    assert by_title["需求"]["node_type"] == "lane"
    assert by_title["需求调研"]["depth"] == 2
    assert by_title["访谈提纲"]["parent_id"] == by_title["需求调研"]["id"]
    assert by_title["访谈提纲"]["depth"] == 3
    assert by_title["需求调研"]["status"] == "done"
    assert by_title["需求调研"]["start_date"] == "2026-03-01"

    activities = await client.get(f"/projects/{project_id}/activities", headers=auth)
    assert any(a["action"] == "import" for a in activities.json())


async def test_import_rejects_empty(client, auth):
    graph = await create_project(client, auth)
    resp = await client.post(
        f"/projects/{graph['project']['id']}/import",
        json={"format": "md", "content": "只有一句话，没有标题也没有列表"},
        headers=auth,
    )
    assert resp.status_code == 422


async def test_export_import_round_trip_keeps_nesting(client, auth):
    graph = await create_project(client, auth, template_lanes=["需求", "设计"])
    source_id = graph["project"]["id"]
    design = next(n for n in graph["nodes"] if n["title"] == "设计")

    sub = await client.post(
        f"/projects/{source_id}/nodes",
        json={"node_type": "lane", "title": "设计评审", "parent_id": design["id"]},
        headers=auth,
    )
    assert sub.status_code == 201
    await client.post(
        f"/projects/{source_id}/nodes",
        json={"node_type": "task", "title": "内部走查", "parent_id": sub.json()["id"]},
        headers=auth,
    )

    exported = await client.get(
        f"/projects/{source_id}/export", params={"format": "md"}, headers=auth
    )
    text = exported.content.decode("utf-8")
    assert "### 设计评审" in text, "L2 子列必须输出成三级标题"

    target = await create_project(client, auth, template_lanes=["占位"])
    target_id = target["project"]["id"]
    imported = await client.post(
        f"/projects/{target_id}/import",
        json={"format": "md", "content": text},
        headers=auth,
    )
    assert imported.status_code == 200, imported.text

    after = await client.get(f"/projects/{target_id}/graph", headers=auth)
    nodes = after.json()["nodes"]
    by_title = {n["title"]: n for n in nodes}
    assert by_title["设计评审"]["parent_id"] == by_title["设计"]["id"]
    assert by_title["设计评审"]["depth"] == 2
    assert by_title["内部走查"]["parent_id"] == by_title["设计评审"]["id"]
    assert by_title["内部走查"]["depth"] == 3
