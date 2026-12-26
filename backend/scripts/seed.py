"""Create a demo account and a realistic multi-main-line project.

Usage (backend running on :8000):
    python scripts/seed.py
"""

from __future__ import annotations

import os
import sys
from datetime import date, timedelta

import httpx

if hasattr(sys.stdout, "reconfigure"):
    if sys.stdout.isatty():
        sys.stdout.reconfigure(errors="replace")
    else:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

BASE = os.environ.get("PFB_API", "http://127.0.0.1:8000/api/v1")
DEMO_EMAIL = "demo@pfb.local"
DEMO_PASSWORD = "demo1234"


def register_or_login(client: httpx.Client, email: str, password: str, name: str) -> str:
    response = client.post(
        f"{BASE}/auth/register",
        json={"email": email, "password": password, "display_name": name},
    )
    if response.status_code == 409:
        response = client.post(f"{BASE}/auth/login", json={"email": email, "password": password})
    response.raise_for_status()
    return response.json()["access_token"]


def main() -> int:
    with httpx.Client(timeout=30) as client:
        token = register_or_login(client, DEMO_EMAIL, DEMO_PASSWORD, "张启明")
        headers = {"Authorization": f"Bearer {token}"}

        projects = client.get(f"{BASE}/projects", headers=headers).json()
        for project in projects:
            if project["name"] == "客户门户系统上线":
                print(f"demo project already exists: {project['id']}")
                print(f"login: {DEMO_EMAIL} / {DEMO_PASSWORD}")
                return 0

        window_start = date.today() - timedelta(days=35)
        window_end = date.today() + timedelta(days=150)
        graph = client.post(
            f"{BASE}/projects",
            headers=headers,
            json={
                "name": "客户门户系统上线",
                "description": "对外客户门户 2.0 上线：需求、设计、开发、测试、上线五阶段，另有招投标与合规审计两条并行主线。",
                "start_date": window_start.isoformat(),
                "end_date": window_end.isoformat(),
                "template_lanes": ["需求", "设计", "开发", "测试", "上线"],
            },
        ).json()
        project_id = graph["project"]["id"]

        def node_id_by_title(title: str) -> str:
            current = client.get(f"{BASE}/projects/{project_id}/graph", headers=headers).json()
            return next(n["id"] for n in current["nodes"] if n["title"] == title)

        def add_lane(title: str, parent_id: str | None = None, color: str | None = None) -> str:
            response = client.post(
                f"{BASE}/projects/{project_id}/nodes",
                headers=headers,
                json={"node_type": "lane", "title": title, "parent_id": parent_id, "color": color},
            )
            response.raise_for_status()
            return response.json()["id"]

        def add_task(
            parent_id: str,
            title: str,
            start: str,
            end: str,
            status: str = "todo",
            color: str | None = None,
            description: str = "",
        ) -> str:
            response = client.post(
                f"{BASE}/projects/{project_id}/nodes",
                headers=headers,
                json={
                    "node_type": "task",
                    "title": title,
                    "parent_id": parent_id,
                    "start_date": start,
                    "end_date": end,
                    "status": status,
                    "color": color,
                    "description": description,
                },
            )
            response.raise_for_status()
            return response.json()["id"]

        lanes = {n["title"]: n["id"] for n in graph["nodes"] if n["node_type"] == "lane"}

        # 以「今天」为基准的相对日期，保证今日线落在演示窗口中间
        base = date.today() - timedelta(days=30)

        def d(offset: int) -> str:
            return (base + timedelta(days=offset)).isoformat()

        # 主研发线任务
        research = add_task(lanes["需求"], "客户访谈（12 家）", d(0), d(15), "done")
        prd = add_task(lanes["需求"], "需求规格说明书 V1", d(7), d(31), "done")
        design = add_task(lanes["设计"], "信息架构与线框图", d(32), d(54), "doing")
        ui = add_task(lanes["设计"], "视觉稿与设计规范", d(42), d(64), "doing")
        api = add_task(lanes["开发"], "门户后端 API", d(55), d(105), "todo")
        web = add_task(lanes["开发"], "门户前端页面", d(64), d(125), "todo")
        case = add_task(lanes["测试"], "测试用例评审", d(121), d(133), "todo")
        uat = add_task(lanes["测试"], "UAT 与缺陷收敛", d(134), d(156), "todo")
        release = add_task(lanes["上线"], "生产发布与监控", d(157), d(174), "todo")

        # L2 子列：设计评审
        review_lane = add_lane("设计评审", parent_id=lanes["设计"], color="#8E4EC6")
        add_task(review_lane, "内部设计走查", d(46), d(52), "doing")
        add_task(review_lane, "客户确认稿", d(53), d(60), "todo")

        # 并行主线 B：招投标
        bid_lane = add_lane("招投标线", color="#F76B15")
        tender = add_task(bid_lane, "招标文件准备", d(3), d(20), "done", color="#F76B15")
        bid = add_task(bid_lane, "投标与澄清", d(21), d(46), "doing", color="#F76B15")
        contract = add_task(bid_lane, "合同签署", d(55), d(74), "todo", color="#F76B15")

        # 并行主线 C：合规审计
        audit_lane = add_lane("合规审计线", color="#12A594")
        security = add_task(audit_lane, "等保 2.0 测评", d(59), d(100), "todo", color="#12A594")
        fix = add_task(audit_lane, "整改与复测", d(101), d(135), "todo", color="#12A594")

        def connect(source: str, target: str, edge_type: str = "flow", label: str | None = None) -> None:
            response = client.post(
                f"{BASE}/projects/{project_id}/edges",
                headers=headers,
                json={
                    "source_id": source,
                    "target_id": target,
                    "edge_type": edge_type,
                    "label": label,
                },
            )
            if response.status_code >= 400:
                print(f"  ! edge {label or edge_type} skipped: {response.json().get('message')}")

        # 任务级流程关系
        connect(research, prd, "flow", "结论汇总")
        connect(prd, design, "flow")
        connect(design, ui, "flow")
        connect(ui, web, "flow")
        connect(api, case, "flow")
        connect(case, uat, "flow")
        connect(uat, release, "flow", "准出")
        connect(tender, bid, "flow")
        connect(bid, contract, "flow")
        connect(security, fix, "flow")
        # 招投标完成才能签合同后的准入 → 归属关系（跨列共享）
        connect(contract, lanes["上线"], "ownership", "合同为准入条件")
        connect(security, lanes["测试"], "ownership", "测试需等保结论")
        # 设计 → 设计评审子列
        connect(design, review_lane, "flow")

        # 并行主线 B/C 与主线的汇合
        connect(bid_lane, lanes["上线"], "flow", "开标完成")
        connect(audit_lane, lanes["上线"], "flow", "合规结论")

        # 成员
        for email, name in (("li.hua@pfb.local", "李华"), ("wang.lei@pfb.local", "王磊")):
            client.post(
                f"{BASE}/auth/register",
                json={"email": email, "password": "demo1234", "display_name": name},
            )
            client.post(
                f"{BASE}/projects/{project_id}/members",
                headers=headers,
                json={"email": email, "role": "editor"},
            )

        # 自动主线
        path = client.post(f"{BASE}/projects/{project_id}/main-paths/auto", headers=headers)
        print("auto main path:", path.status_code, len(path.json().get("node_ids", [])) if path.status_code < 400 else path.text)

        print(f"project created: {project_id}")
        print(f"login: {DEMO_EMAIL} / {DEMO_PASSWORD}")
        print("today:", date.today(), "-> demo window", date.today() + timedelta(days=0))
        return 0


if __name__ == "__main__":
    sys.exit(main())
