# 项目看板 · Project Flow Board

上半屏月 / 周 / 日三级时间轴，下半屏思维导图式关系画布的项目管理工具。
后端 FastAPI + PostgreSQL，前端 React + React Flow。

> 想知道"做完了没、该怎么验"：直接看 [VERIFICATION.md](VERIFICATION.md)（一页纸验收报告：
> 需求 → 代码位置 → 复验命令 → 实测数字）。

## 已实现的能力

**画布（下 2/3）**

- 固定节点「项目立项 / 项目结束」不可删除；新项目自动生成默认 L1 列并连好流程
- 「项目立项 / 项目结束」与第一行任务顶部对齐，不再垂直居中
- 列以泳道形式呈现：列与列之间用通高竖线分隔（类 Excel 列线 / Visio 甬道），L+1 子列紧贴父列、共用同一条基准线
- 所有列头（含 L2 子列）固定在同一行，列位置自动对齐，拖动任务不会带动表头
- 任务四周留 52px、行距 34px，列宽 380px，便于连线走线
- 甬道只作容器：不显示连线端点、也不能作为连线起点或终点；连线只在任务与里程碑之间建立
- 列可向右扩「＋同级」、向下扩「＋子列（L+1）」，深度上限 L5（服务端强校验）
- 工具栏常驻「＋ 列」；项目一列都没有时画布中央显示「＋ 新建第一个列」（避免删光列后无入口）
- 列可折叠（子列与任务一并收起），支持「折叠全部 / 展开全部」与「整理布局」（清空手动坐标）
- 选中列 / 任务后：Enter 新建任务、Tab 缩进成上一个兄弟的子级、Shift+Tab 提升一级
- 列内新建任务、任务跨列拖拽改归属、同列拖拽排序、**任务拖到任务上变子任务**（缩进渲染，可「提升一级」）
- 单击任务在右下角打开详情面板：名称、状态、负责人、起止日期、颜色、详细描述、附件（≤20MB，可上传/下载/删除）
- 三种连线：**流程线**（带箭头、参与防环）、**归属线**（细实线、可多条、表达跨列共享）、**参考线**（虚线）；全部为圆滑贝塞尔曲线
- 删除连线：点击连线即选中，中点「✕」常驻、底部同时出现「删除连线」；只悬停时也会临时显示 ✕
- 成环拦截：前端/服务端双校验，返回会成环的节点路径
- 多条主线：可「生成自动主线」（流程图中立项 → 结束的最长路径），点胶囊进入聚焦模式
- 主线断开时胶囊上出现 ⚠ 并提示断在哪一步
- 选中节点 / 连线可删除，Delete 键删除，Ctrl+Z / Ctrl+Shift+Z 撤销重做
- 批量操作：Shift / Ctrl 点选或框选多个节点 → 改状态、设负责人、置为未排期、批量删除（一次提交、可撤销）
- 右侧详情抽屉：状态、负责人、起止日期、颜色、描述、关联连线（含标签与线型编辑）、活动日志

**时间轴（上 1/3）**

- 月 / 周 / 日三种粒度（每格依次为一个月 / 一周 / 一天），列宽跟着粒度走（月 168px ≈ 总览一屏看完整段工期、周 92px、日 40px），相当于总览 / 标准 / 明细三档；表头随粒度累进加层：月只显示月，周显示「月 / 周」，日显示「月 / 周 / 日」
- 任务条按起止日期渲染，已完成置灰，今日红线
- 今日所在周 / 月高亮，首尾留白，50%~400% 缩放
- 高度三档：`收`（只留一条工具栏）、`适`（自适应内容高度，默认）、`满`（铺满内容区）；也可拖拽分隔条自由调节
- 信息密度随高度切换：收 / 适只显示主线任务（带「仅主线」提示），满屏展开全部任务
- 甘特图两种视角可切换：**甬道**（满屏：列行汇总 + 每个任务独占一行，按列/任务父子缩进）与 **L1**（低高度只列 L1 级任务；满屏展开全部层级，不显示里程碑，按列层级与任务父子缩进）
- 甘特层级同时参考物理父子与流程连线：L2 任务连到更高层任务时，自动以 `↳` 缩进显示为该任务的子行
- 1/3 高度也区分视角：甬道显示 L1 汇总条与里程碑行；L1 显示任务线（无里程碑行），按父子缩进
- 视图偏好记忆：时间轴粒度（月 / 周 / 日）、高度档位与上下分栏比例存在 localStorage，刷新/重进项目后保持
- 任务条可拖拽改期：拖条体整体平移，拖两端改起止
- 进度条粗细随层级递减（L1 最粗、越深越细）；条两端各有 12px 拖拽区，可分别调整开始 / 结束日期
- 时间轴缩放 50%~400%
- 点击某一格即筛选：画布中该周期内无活动的节点淡出
- 点击任务条定位到画布并打开详情
- 「未排期」面板列出所有没有日期的任务，点一条直接去补日期

**其它**

- 协作：节点 / 页面都能评论，正文里 @ 同事会自动生成站内通知并标红未读；通知铃铛在项目列表和看板顶栏，点开可直接跳到对应任务（`/?project=…&node=…` 深链）
- 工作日历：项目级设置周一~周日哪几天上班、额外放哪些节假日；工期、浮动时间、关键路径全部按工作日折算
- 全局搜索 + 命令面板：`Ctrl / ⌘ + K` 唤起，跨项目搜任务 / 列 / 页面标题，也能搜到文档正文和表格单元格里的文字（带上下文摘要），回车直接跳过去；面板空态还带「新建文档 / 表格、回到看板、切换主题」等快捷操作
- 快捷键指南：按 `?` 打开，列出画布手势、甘特操作和全局快捷键
- 关键路径（CPM）：按流程连线算早开始/早完成、晚开始/晚完成与浮动时间，关键任务在甘特条左侧打红标（折叠时列汇总条也会标），工具栏显示「关键路径 N · 总工期 X 个工作日」，条上悬停可看工期与浮动天数
- 基线对比：把当前排期存成基线，时间轴一键切换「计划 vs 实际」——任务条上方显示基线幽灵条，悬停提示比基线晚/早几天
- 邮件通知：配好 SMTP 后，被 @ 和接到评论的人会收到邮件（Outlook / Microsoft 365 用 `smtp.office365.com:587` + STARTTLS；没配就只发站内通知）
- 我的任务：项目列表右侧汇总所有指派给自己的任务，按逾期 / 3 天内 / 有日期 / 未排期排序，点击直达
- 写冲突保护：客户端写操作带 `X-PFB-Base-Version`，服务端比对 `graph_version`，别人改过就返回 409 并自动刷新，避免后写者静默覆盖
- 多页签工作区：底部 Excel 式标签栏，第一页固定是项目看板（不可删），其余可自由新增「在线文档 / 在线表格」，支持新建、重命名（双击或右键）、左移右移、删除，顺序与内容都存库
- 在线文档：Tiptap 富文本（标题 / 列表 / 引用 / 代码块 / 分隔线），停止输入自动保存，只读分享页同样可看
- 在线表格：Univer 表格引擎，公式栏 / 格式工具栏齐全；**一个页面就是一张表**（底部不提供子表页签，导入多 sheet 的 xlsx 只取第一张），支持导入导出 xlsx（值、公式、合并单元格经 SheetJS 转换），按页签懒加载不影响看板首屏
- 登录 / 注册（JWT），项目列表，角色 Owner / Editor / Viewer（写接口服务端校验）
- 项目设置（改名 / 描述 / 起止日期 / 归档 / 删除）、成员面板（增删成员、改角色，保护最后一个 Owner）
- 只读分享：生成带有效期的链接，汇报对象免登录查看画布与时间轴，可随时吊销
- 界面换肤：基于 Astryx 令牌体系的双主题（默认浅色 Neutral / 可切深色 Gothic），项目列表右上角一键切换，选择记在 localStorage；所有配色走语义变量，改 `styles.css` 顶部的令牌即可整体换色
- 导入导出：Markdown（可回灌，保留列/子列/子任务层级）、CSV（Excel 直接打开）、JSON（完整图）
- 全局搜索（Enter 定位并居中）、按状态 / 负责人 / 时间区间筛选、未排期计数、自动保存与同步状态、审计日志
- 每次结构变更 `graph_version` +1，批量接口单事务（失败整体回滚）

## 快速开始（开发环境）

前置：Python 3.12+、Node 18+、Docker（仅用于跑 PostgreSQL）。

邮件通知（可选，不配只发站内通知）：在 `backend/.env` 或环境变量里设置
`PFB_SMTP_HOST=smtp.office365.com`、`PFB_SMTP_PORT=587`、`PFB_SMTP_USER=你的邮箱`、
`PFB_SMTP_PASSWORD=应用密码`、`PFB_SMTP_FROM=你的邮箱`、`PFB_WEB_BASE_URL=http://你的域名`。

```powershell
# 1. 起数据库 + 迁移 + 构建前端 + 启动 API（一条命令）
powershell -ExecutionPolicy Bypass -File scripts/dev.ps1

# 2. 另开一个窗口灌演示数据（账号 demo@pfb.local / demo1234）
powershell -ExecutionPolicy Bypass -File scripts/seed.ps1
```

`dev.ps1` 第 0 步会自检 Python 依赖：没有 `.venv` 就建一个，缺包就按
`backend/requirements.txt` 装好（先试官方源，不通再走清华镜像）。幂等，第二次起跳过安装。
想自己控制解释器就先手动建好并装依赖：

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

内网或代理环境可用 `$env:PFB_PIP_INDEX = "https://your-mirror/simple"` 指定源。

打开 <http://127.0.0.1:8000> 即可（FastAPI 同时托管前端 `frontend/dist`）。

跑全部质量门禁（一条命令，改完代码先跑这个）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\verify.ps1
# [PASS] backend pytest  --  34 passed
# [PASS] frontend vitest --  Tests  31 passed (31)
# [PASS] frontend build  --  ✓ built in 1.78s
# [PASS] acceptance (live API)  --  10/10 项通过
# ALL GATES PASS (4/4)   exit 0
```

`-SkipAcceptance` 跳过需要 API 在跑的验收脚本；服务没起时这项会显示 `[SKIP]` 而不是失败。
想单独跑某道门禁，原始命令是 `cd backend; ..\.venv\Scripts\python.exe -m pytest -q`
和 `cd frontend; npx vitest run`。

只改前端时：

```powershell
cd frontend
npm run dev     # http://127.0.0.1:5173，/api 已代理到 8000
```

（已验证：Vite 327ms 就绪，`/api` 代理转发正常，浏览器里登录 → 项目 → 画布可用。）

## 用 Docker 部署

```bash
# 1) 先构建前端产物（镜像里直接拷贝 dist，不需要 node 镜像）
cd frontend && npm ci && npm run build && cd ..

# 2) 起服务
docker compose up -d --build
docker compose exec api python scripts/seed.py   # 可选：灌演示数据
```

服务在 <http://localhost:8000>，数据存在 `pfb_pgdata` 卷里，首次启动自动迁移。

只想单独构建 / 起一个容器验证（不动 compose 数据卷，端口 8001）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-image.ps1 -Run
```

> 镜像为单阶段（`python:3.12-slim` + 预构建的 `frontend/dist`），因此在拉不到 node 镜像的
> 内网 / 代理环境里也能构建。pip 默认走清华镜像，可用 `--build-arg PIP_INDEX_URL=...` 覆盖。

## 配置

环境变量前缀 `PFB_`（见 `backend/.env.example`）：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PFB_DATABASE_URL` | `postgresql+asyncpg://pfb:pfb@localhost:55432/pfb` | 异步驱动 URL |
| `PFB_JWT_SECRET` | `dev-secret-change-me-in-production` | 生产环境务必替换 |
| `PFB_MAX_DEPTH` | `5` | 列 / 任务最大层级 |
| `PFB_ACCESS_TOKEN_MINUTES` | `720` | 令牌有效期（分钟） |
| `PFB_RATE_LIMIT_ENABLED` | `true` | 是否开启接口限流 |
| `PFB_LOGIN_RATE_LIMIT` | `5` | 登录 / 注册每 IP 每分钟次数 |
| `PFB_API_RATE_LIMIT` | `100` | 其它接口每用户（未登录按 IP）每分钟次数 |

## 备份与恢复

```powershell
powershell -ExecutionPolicy Bypass -File scripts\backup.ps1          # 导出到 backups\pfb-<时间戳>.sql.gz，保留最近 7 份
powershell -ExecutionPolicy Bypass -File scripts\restore.ps1 -File backups\pfb-20261224-204805.sql.gz
```

备份走容器内 `pg_dump | gzip` 再 `docker cp` 出来，避免 Windows 侧编码/换行被改写。
恢复会覆盖同名库，脚本默认要求输入 `yes` 确认（自动化可加 `-Force`）。

## 导入导出

- 界面：「项目设置 → 导入 / 导出」
- 导出 Markdown 会按 `## 列名` / `- 任务 | 状态 | 起止` 输出，子列用 `###`，可原样导回另一个项目
- 导出 CSV 带 UTF-8 BOM，Excel 双击打开不乱码
- 导入只新增节点，不会覆盖现有内容；格式样例见 [docs/sample-import.md](docs/sample-import.md)

## 测试

```powershell
cd backend
python -m pytest -q          # 17 个接口用例，自动建/清 pfb_test 库

cd ../frontend
npx vitest run               # 31 个单元测试（改期换算 / 布局折叠 / 拖拽命中 / 缩进提升 / 布局性能）
```

覆盖：注册登录、项目脚手架、L+1 与层级上限、任务移动排序、成环拦截、归属线不参与校验、
里程碑不可删、删除级联与恢复、批量事务回滚、三档时间轴分桶、自动主线去重、Viewer 403、
审计日志、`meta` 折叠字段读写、项目改期与归档只读。

```powershell
cd frontend
npm run build                # tsc 严格模式 + vite 构建
```

规模压测（会自建 20 列 × 48 任务的临时项目，跑完可用 `DELETE /projects/{id}` 清掉）：

```powershell
cd backend
python scripts/load_test.py 1000
```

实测（本机）：`GET /graph` p50 50ms / 487KB，timeline 月档 p50 42ms，写接口 p50 15ms，
前端 982 个节点首屏 933ms。

按最初需求逐条验收（起一个临时项目跑完自动删除）：

```powershell
cd backend
python scripts/acceptance.py
```

脚本输出用 `[OK] / [!!]` 标记（避免 Windows 默认控制台编码导致的 `UnicodeEncodeError`）；
若提示「登录被限流」，等 60 秒再跑即可（登录接口 5 次/分/IP）。

## 目录结构

```
backend/
  app/
    api/          # auth / projects / nodes / edges / batch / timeline / main_paths / members
    services/     # graph(树与连线规则) / timeline(分桶) / paths(最长路径)
    models.py     # 9 张表
    schemas.py    # Pydantic v2
  alembic/        # 迁移
  tests/          # pytest + httpx + 真库
  scripts/        # seed.py 演示数据 / smoke.py 冒烟报告
frontend/
  src/
    pages/        # Login / Projects / Board
    components/   # GraphCanvas / Timeline / nodes / DetailDrawer
    utils/        # layout(列树布局) / date
docs/
  01-requirements.md    # 需求文档
  02-project-plan.md    # 项目计划
  03-implementation.md  # 实施说明与需求对照
scripts/                # dev(起服务) / verify(四道门禁) / seed / backup / restore
```

## 已知限制

1. 撤销栈只在内存中，刷新后清空；跨用户撤销未处理。
2. 多人同时编辑是「最后写入生效 + graph_version 提示」，没有实时协同 / CRDT；进程内限流在多实例下需换 Redis。
3. 画布初始缩放固定，超宽项目需手动平移（左下控件有「适配屏幕」）。
4. 时间轴任务条重叠时不做分层，按日期叠放。
5. 甘特不做自动排程 / 关键路径计算；流程线只承担可视化与成环校验。
6. 移动端布局、评论与通知、跨项目总览未做。
7. 项目被删除或权限被收回时，正在打开的画布会切到失效页（该页上的改动不会保存），需返回列表重新进入。

设计取舍与后续排期见 [docs/02-project-plan.md](docs/02-project-plan.md)。
