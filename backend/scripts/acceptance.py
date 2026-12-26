"""按最初的需求逐条验收（对真实 API 跑，用一个临时项目，结束自动删除）。

用法：python scripts/acceptance.py
"""

from __future__ import annotations

import sys
from datetime import date, timedelta

import httpx

# 控制台按自身代码页输出（GBK 也能显示中文）；被管道/重定向时改 UTF-8，
# 否则父进程按 UTF-8 解码会把中文变成乱码。
if hasattr(sys.stdout, "reconfigure"):
    if sys.stdout.isatty():
        sys.stdout.reconfigure(errors="replace")
    else:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

BASE = "http://127.0.0.1:8000/api/v1"

results: list[tuple[bool, str, str]] = []


def check(ok: bool, name: str, detail: str = "") -> None:
    results.append((ok, name, detail))
    print(f"[{'OK' if ok else '!!'}] {name}{('  — ' + detail) if detail else ''}")


def login(client: httpx.Client, email: str, password: str) -> str:
    """统一登录入口：被限流时给出明确提示而不是 KeyError。"""
    response = client.post("/auth/login", json={"email": email, "password": password})
    if response.status_code == 429:
        print("登录被限流（5 次/分/IP）。请等 60 秒再跑，或临时设置 PFB_LOGIN_RATE_LIMIT 调高。")
        raise SystemExit(2)
    if response.status_code != 200:
        print(f"登录失败（{email}）：{response.status_code} {response.text[:120]}")
        raise SystemExit(2)
    return response.json()["access_token"]


def main() -> int:
    client = httpx.Client(base_url=BASE, timeout=30)
    token = login(client, "demo@pfb.local", "demo1234")
    headers = {"Authorization": f"Bearer {token}"}

    today = date.today()
    graph = client.post(
        "/projects",
        headers=headers,
        json={
            "name": f"验收-{today.isoformat()}",
            "start_date": (today - timedelta(days=10)).isoformat(),
            "end_date": (today + timedelta(days=80)).isoformat(),
            "template_lanes": ["需求"],
        },
    ).json()
    pid = graph["project"]["id"]

    try:
        # 1 固定节点 + 默认 L1 列
        milestones = [n for n in graph["nodes"] if n["node_type"] == "milestone"]
        lanes = [n for n in graph["nodes"] if n["node_type"] == "lane"]
        check(
            len(milestones) == 2
            and {m["meta"].get("role") for m in milestones} == {"start", "end"}
            and len(lanes) == 1
            and lanes[0]["depth"] == 1,
            "必有「项目立项 / 项目结束」+ 默认 L1 列",
            f"milestones={len(milestones)} lanes={len(lanes)}",
        )

        start_id = next(m["id"] for m in milestones if m["meta"]["role"] == "start")
        end_id = next(m["id"] for m in milestones if m["meta"]["role"] == "end")
        check(
            any(e["source_id"] == start_id and e["target_id"] == lanes[0]["id"] for e in graph["edges"])
            and any(e["target_id"] == end_id for e in graph["edges"]),
            "立项 → 列 → 结束 自动连好",
        )

        # 2 每列建任务
        task = client.post(
            f"/projects/{pid}/nodes",
            headers=headers,
            json={
                "node_type": "task",
                "title": "验收任务",
                "parent_id": lanes[0]["id"],
                "start_date": today.isoformat(),
                "end_date": (today + timedelta(days=5)).isoformat(),
            },
        )
        check(task.status_code == 201, "列内可新建任务", f"status={task.status_code}")

        # 3 加列：L1 同级 + 当前列 L+1，且 L6 被拦
        sibling = client.post(
            f"/projects/{pid}/nodes",
            headers=headers,
            json={"node_type": "lane", "title": "同级列"},
        )
        child = client.post(
            f"/projects/{pid}/nodes",
            headers=headers,
            json={"node_type": "lane", "title": "子列L2", "parent_id": lanes[0]["id"]},
        )
        check(
            sibling.status_code == 201
            and sibling.json()["depth"] == 1
            and child.status_code == 201
            and child.json()["depth"] == 2,
            "列后可加 L1 同级列 / L+1 子列",
        )

        deep = child.json()
        for level in (3, 4, 5):
            deep = client.post(
                f"/projects/{pid}/nodes",
                headers=headers,
                json={"node_type": "lane", "title": f"L{level}", "parent_id": deep["id"]},
            ).json()
        too_deep = client.post(
            f"/projects/{pid}/nodes",
            headers=headers,
            json={"node_type": "lane", "title": "L6", "parent_id": deep["id"]},
        )
        check(
            too_deep.status_code == 422 and too_deep.json()["code"] == "DEPTH_LIMIT_EXCEEDED",
            "层级上限生效（L5 之后拒绝）",
            f"status={too_deep.status_code}",
        )

        # 4 连线区分归属 / 流程，且流程线防环
        flow = client.post(
            f"/projects/{pid}/edges",
            headers=headers,
            json={"source_id": lanes[0]["id"], "target_id": sibling.json()["id"], "edge_type": "flow"},
        )
        cycle = client.post(
            f"/projects/{pid}/edges",
            headers=headers,
            json={"source_id": sibling.json()["id"], "target_id": lanes[0]["id"], "edge_type": "flow"},
        )
        own = client.post(
            f"/projects/{pid}/edges",
            headers=headers,
            json={
                "source_id": sibling.json()["id"],
                "target_id": lanes[0]["id"],
                "edge_type": "ownership",
            },
        )
        check(
            flow.status_code == 201 and cycle.status_code == 409 and own.status_code == 201,
            "连线区分流程 / 归属，流程线成环被拦",
            f"flow={flow.status_code} cycle={cycle.status_code} ownership={own.status_code}",
        )

        # 5 多条主线：自动 + 手动
        auto = client.post(f"/projects/{pid}/main-paths/auto", headers=headers)
        manual = client.post(
            f"/projects/{pid}/main-paths",
            headers=headers,
            json={"name": "验收主线B", "node_ids": [start_id, lanes[0]["id"], end_id]},
        )
        paths = client.get(f"/projects/{pid}/main-paths", headers=headers).json()
        check(
            auto.status_code == 201 and manual.status_code == 201 and len(paths) == 2,
            "支持一条或多条主线并行",
            f"paths={len(paths)}",
        )

        # 6 时间轴年 / 月 / 周三档
        counts = {}
        for granularity in ("year", "month", "week"):
            data = client.get(
                f"/projects/{pid}/timeline", headers=headers, params={"granularity": granularity}
            ).json()
            counts[granularity] = len(data["buckets"])
        check(
            counts["year"] >= 1 and counts["month"] > counts["year"] and counts["week"] > counts["month"],
            "时间轴年 / 月 / 周三种维度",
            f"buckets={counts}",
        )

        # 7 导出 / 分享
        md = client.get(f"/projects/{pid}/export", headers=headers, params={"format": "md"})
        share = client.post(
            f"/projects/{pid}/share-links", headers=headers, json={"expires_in_days": 1}
        ).json()
        anon = client.get(f"/share/{share['token']}/graph")
        check(
            md.status_code == 200 and "## 同级列" in md.content.decode("utf-8") and anon.status_code == 200,
            "可导出 Markdown、可生成只读分享",
            f"export={md.status_code} share={anon.status_code}",
        )

        # 8 权限
        viewer_email = f"acc-viewer-{today.isoformat()}@example.com"
        client.post(
            "/auth/register",
            json={"email": viewer_email, "password": "viewer123", "display_name": "验收只读"},
        )
        client.post(
            f"/projects/{pid}/members",
            headers=headers,
            json={"email": viewer_email, "role": "viewer"},
        )
        viewer_token = login(client, viewer_email, "viewer123")
        blocked = client.post(
            f"/projects/{pid}/nodes",
            headers={"Authorization": f"Bearer {viewer_token}"},
            json={"node_type": "lane", "title": "不应该成功"},
        )
        check(blocked.status_code == 403, "Viewer 只读（写接口 403）", f"status={blocked.status_code}")

    finally:
        client.delete(f"/projects/{pid}", headers=headers)

    passed = sum(1 for ok, _, _ in results if ok)
    print(f"\n{passed}/{len(results)} 项通过")
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
