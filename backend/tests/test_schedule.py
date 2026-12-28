import pytest

from tests.conftest import register

pytestmark = pytest.mark.anyio


async def make_project(client, headers, **overrides):
    payload = {
        "name": "排期测试",
        "start_date": "2026-01-05",  # 周一
        "end_date": "2026-02-27",
        "template_lanes": ["需求"],
        **overrides,
    }
    response = await client.post("/projects", json=payload, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


async def make_task(client, headers, project_id, lane_id, title, start, end):
    response = await client.post(
        f"/projects/{project_id}/nodes",
        json={
            "node_type": "task",
            "title": title,
            "parent_id": lane_id,
            "start_date": start,
            "end_date": end,
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


async def connect(client, headers, project_id, source, target, edge_type="flow"):
    response = await client.post(
        f"/projects/{project_id}/edges",
        json={"source_id": source, "target_id": target, "edge_type": edge_type},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


async def test_calendar_defaults_and_update(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    assert graph["project"]["calendar"]["workdays"] == [1, 2, 3, 4, 5]

    updated = await client.patch(
        f"/projects/{project_id}/calendar",
        json={"workdays": [1, 2, 3, 4, 5, 6], "holidays": ["2026-01-07"]},
        headers=auth,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["calendar"]["workdays"] == [1, 2, 3, 4, 5, 6]

    bad = await client.patch(
        f"/projects/{project_id}/calendar", json={"workdays": []}, headers=auth
    )
    assert bad.status_code == 422


async def test_schedule_marks_critical_path(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")

    # 主链：A(1/5-1/9) -> B(1/12-1/16) -> C(1/19-1/23)，全是工作日
    a = await make_task(client, auth, project_id, lane["id"], "A", "2026-01-05", "2026-01-09")
    b = await make_task(client, auth, project_id, lane["id"], "B", "2026-01-12", "2026-01-16")
    c = await make_task(client, auth, project_id, lane["id"], "C", "2026-01-19", "2026-01-23")
    # 旁支：D 排在后面但有富余时间
    d = await make_task(client, auth, project_id, lane["id"], "D", "2026-01-26", "2026-01-30")

    await connect(client, auth, project_id, a["id"], b["id"])
    await connect(client, auth, project_id, b["id"], c["id"])
    await connect(client, auth, project_id, c["id"], d["id"])

    schedule = await client.get(f"/projects/{project_id}/schedule", headers=auth)
    assert schedule.status_code == 200, schedule.text
    data = schedule.json()
    by_title = {item["title"]: item for item in data["items"]}

    assert by_title["A"]["duration"] == 5  # 周一到周五
    assert by_title["A"]["float"] == 0
    assert by_title["B"]["es"] == "2026-01-12"
    assert by_title["C"]["critical"] is True
    assert set(data["critical_ids"]) == {a["id"], b["id"], c["id"], d["id"]}


async def test_schedule_respects_holidays(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    # 1/5-1/9 里放一天假，工期应变成 4 个工作日
    await client.patch(
        f"/projects/{project_id}/calendar",
        json={"workdays": [1, 2, 3, 4, 5], "holidays": ["2026-01-07"]},
        headers=auth,
    )
    task = await make_task(client, auth, project_id, lane["id"], "含假期", "2026-01-05", "2026-01-09")
    schedule = (await client.get(f"/projects/{project_id}/schedule", headers=auth)).json()
    item = next(row for row in schedule["items"] if row["node_id"] == task["id"])
    assert item["duration"] == 4


async def test_schedule_float_for_late_branch(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")

    a = await make_task(client, auth, project_id, lane["id"], "A", "2026-01-05", "2026-01-09")
    b = await make_task(client, auth, project_id, lane["id"], "B", "2026-01-12", "2026-01-16")
    # 旁支：与 A 并行、只做三天、结束得早 -> 有正浮动时间
    side = await make_task(client, auth, project_id, lane["id"], "旁支", "2026-01-05", "2026-01-07")
    await connect(client, auth, project_id, a["id"], b["id"])

    schedule = (await client.get(f"/projects/{project_id}/schedule", headers=auth)).json()
    by_title = {item["title"]: item for item in schedule["items"]}
    assert by_title["A"]["float"] == 0
    assert by_title["B"]["float"] == 0
    assert by_title["旁支"]["float"] >= 1
    assert by_title["旁支"]["critical"] is False


async def test_baseline_snapshot_and_compare(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    lane = next(n for n in graph["nodes"] if n["node_type"] == "lane")
    task = await make_task(client, auth, project_id, lane["id"], "任务", "2026-01-05", "2026-01-09")

    created = await client.post(
        f"/projects/{project_id}/baselines", json={"name": "初始计划"}, headers=auth
    )
    assert created.status_code == 201, created.text
    assert created.json()["count"] == 1

    listed = await client.get(f"/projects/{project_id}/baselines", headers=auth)
    assert len(listed.json()) == 1
    baseline_id = listed.json()[0]["id"]

    detail = await client.get(f"/projects/{project_id}/baselines/{baseline_id}", headers=auth)
    assert detail.status_code == 200
    assert detail.json()["items"][0]["node_id"] == task["id"]
    assert detail.json()["items"][0]["start"] == "2026-01-05"

    # 改期后，基线仍是旧值
    await client.patch(
        f"/nodes/{task['id']}", json={"end_date": "2026-01-14"}, headers=auth
    )
    detail2 = await client.get(f"/projects/{project_id}/baselines/{baseline_id}", headers=auth)
    assert detail2.json()["items"][0]["end"] == "2026-01-09"

    removed = await client.delete(f"/projects/{project_id}/baselines/{baseline_id}", headers=auth)
    assert removed.status_code == 204


async def test_baseline_requires_dated_tasks(client, auth):
    graph = await make_project(client, auth)
    project_id = graph["project"]["id"]
    response = await client.post(f"/projects/{project_id}/baselines", json={}, headers=auth)
    assert response.status_code == 422
