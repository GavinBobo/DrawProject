# 验收报告（VERIFICATION）

> 一页纸：**你的要求 → 代码在哪 → 怎么复验 → 实测结果**。
> 记录时间：2026-12-24 · 环境：Windows 11 / Python 3.13.7 / Node 22.19.0 / PostgreSQL 17（容器）

## 0. 规模

| 项 | 数字 |
| --- | --- |
| 后端 Python | 40 个文件 / 3 921 行，37 个 REST 端点 |
| 前端 TS/CSS | 20 个文件 / 5 241 行 |
| 数据库 | 9 张业务表 + `alembic_version`，3 个 Alembic 迁移 |
| 测试 | 后端 34 + 前端 31 |

## 1. 界面实拍

![看板界面](docs/screenshot-board.png)

上半屏时间轴（年 / 月 / 周三档，两级表头），下半屏关系画布：`项目立项` → L1 列（需求 / 设计 / 开发 / 测试 / 上线 /
招投标线 / 合规审计线）→ `项目结束`，L2 子列嵌在父列内部；蓝色实线为流程关系，细实线为归属关系，虚线为参考关系。

## 2. 你最初提的要求，逐条对账

| # | 你的原话 | 实现位置 | 复验方式 | 结果 |
| --- | --- | --- | --- | --- |
| 1 | 上半屏是时间轴，维度是年 / 月 / 周 | `frontend/src/components/Timeline.tsx` + `backend/app/services/timeline.py` | `acceptance.py` 第 8 条；UI 点年 / 月 / 周 | ✅ 三档分桶 `year 2 / month 4 / week 13` |
| 2 | 下面 2/3 是类似思维导图的画布 | `GraphCanvas.tsx` + `utils/layout.ts`（列树布局） | 打开项目即可；分界线可拖 | ✅ 默认 30% / 70%，画布含 8 列 |
| 3 | 必定有「项目立项」「项目结束」两个节点 | 建项目事务 `routes_projects.py::scaffold_project` | `acceptance.py` 第 1、2 条 | ✅ 2 个里程碑 + 自动连线 |
| 4 | 两者之间是默认 L1 列 | 同上 + `layout.ts` 的 `LANE_HEADER` | 同上 | ✅ 新项目自带 L1 列 |
| 5 | 每列都能新建任务 | `LaneNode` 底部按钮 / Enter / `POST /nodes` | `acceptance.py` 第 3 条 | ✅ 201 |
| 6 | 每列后面能加列（L1 或当前列 L+1） | 列头「＋同级 / ＋子列」+ `create_node` 深度校验 | `acceptance.py` 第 4、5 条 | ✅ L6 被 422 拒绝 |
| 7 | 通过连线区分**归属关系**与**流程关系** | `edges.edge_type ∈ {flow, ownership, reference}` | `acceptance.py` 第 6 条 | ✅ flow 201 / 成环 409 / ownership 201 |
| 8 | 一条主线或多条主线并行 | `services/paths.py`（最长路径）+ 手动画线 | `acceptance.py` 第 7 条 | ✅ 自动 + 手动共 2 条 |
| 9 | 后端 FastAPI、数据库 PostgreSQL | `backend/` + `alembic/` | `docker ps` / `\dt` | ✅ FastAPI 0.135 + PG 17，9 张业务表 |
| 10 | 先给需求文档和项目计划 | `docs/01-requirements.md`、`docs/02-project-plan.md` | 直接打开 | ✅ 另有 `03-implementation.md` 做逐条对照 |

## 3. 复验命令（3 分钟跑完）

最省事：一条命令跑完四道门禁，任一失败退出码非 0。

```powershell
powershell -ExecutionPolicy Bypass -File scripts\verify.ps1
# ALL GATES PASS (4/4)
```

分步执行：

```powershell
# ① 一键起服务（自检 venv/依赖 → 起库 → 迁移 → 构建前端 → 启 API）
powershell -ExecutionPolicy Bypass -File scripts\dev.ps1

# ② 灌演示数据（另开窗口）
powershell -ExecutionPolicy Bypass -File scripts\seed.ps1

# ③ 后端接口测试
cd backend; ..\.venv\Scripts\python.exe -m pytest -q    # 期望 34 passed

# ④ 前端单测 + 构建
cd ..\frontend; npx vitest run                  # 期望 31 passed
npm run build                                   # tsc strict 通过

# ⑤ 按最初需求逐条验收（自建临时项目，跑完自删）
cd ..\backend; python scripts\acceptance.py     # 期望 10/10

# ⑥ 规模压测（可选，会建 982 节点的临时项目）
python scripts\load_test.py 1000
```

## 4. 关键实测数字

| 指标 | 目标 | 实测 | 采集方式 |
| --- | --- | --- | --- |
| `GET /graph`（982 节点，487KB） | P95 < 300ms | **p50 50ms / max 95ms** | `load_test.py` 5 次取中位 |
| 时间轴聚合（月 / 周） | P95 < 200ms | **42ms / 78ms** | 同上 |
| 写接口 `PATCH /nodes` | P95 < 200ms | **15ms** | 同上 |
| 前端首屏 982 节点 | < 1.5s | **933ms** | 浏览器内统计节点出现时间 |
| 列树布局（1002 节点） | 线性可控 | **~10ms**，翻倍不平方增长 | `layout.perf.test.ts` |
| 容器镜像构建 | — | **21s / 343MB**；容器内 `/healthz` 200、SPA 资源 200 | `docker build` + `docker run` |
| 备份 / 恢复 | 可恢复 | 8.6KB dump → 清库 → 恢复后 26 节点 / 21 连线全回来 | `scripts/backup.ps1` / `restore.ps1` |
| 接口限流 | 登录 5 次 / 分 | 第 6 次 **429** + `Retry-After: 60` | 连打 7 次错误密码 |

## 5. 质量门槛

| 门槛 | 状态 |
| --- | --- |
| 后端 `pytest` | 34 passed |
| 前端 `vitest` | 31 passed（日期 / 布局 / 拖拽命中 / 缩进提升 / 性能） |
| `tsc` 严格模式 + `vite build` | 通过 |
| 验收脚本 | 10/10 |
| 权限 | Viewer 写 403、非成员 403、归档项目写 409（归档 / 删除等管理动作放行） |
| 审计日志 | 每次写操作留 actor / action / before / after |

## 6. 已知限制（明确不做）

| 项 | 说明 |
| --- | --- |
| 实时协同 | 单写者模型：乐观更新 + 版本号，无 OT / CRDT；多实例限流需换 Redis |
| WebSocket 广播 | 未做，靠手动刷新 / 重新进入项目 |
| 移动端 | 只保证 ≥1280×800 桌面浏览器 |
| 甘特自动排程 | 不做关键路径计算，只做可视化与成环校验 |
| 跨项目视图 | 只有项目卡片列表，无 Portfolio 汇总 |
| 刷新后撤销栈 | 前端内存态，刷新即清空（文档已注明） |
