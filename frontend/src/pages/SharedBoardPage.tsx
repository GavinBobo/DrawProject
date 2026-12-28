import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import DetailDrawer from "../components/DetailDrawer";
import DocPage from "../components/DocPage";
import GraphCanvas from "../components/GraphCanvas";
import PageTabs from "../components/PageTabs";
const SheetPage = lazy(() => import("../components/SheetPage"));
import Timeline from "../components/Timeline";
import type { Activity, GraphResponse, PageDetail, PageMeta, TimelineResponse } from "../types";
import { computeLayout } from "../utils/layout";
import { splitHeightStyle, type TimelineLayout } from "../utils/split";

const noop = () => {};

export default function SharedBoardPage({ token }: { token: string }) {
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [timeline, setTimeline] = useState<TimelineResponse | null>(null);
  const [granularity, setGranularity] = useState<"month" | "week" | "day">("week");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [bucketRange, setBucketRange] = useState<{ start: string; end: string } | null>(null);
  const [splitRatio] = useState(0.32);
  const [layoutMode, setLayoutMode] = useState<TimelineLayout>("auto");
  const [autoHeight, setAutoHeight] = useState(320);
  const [ganttMode, setGanttMode] = useState<"lane" | "hierarchy">("lane");
  const [error, setError] = useState<string | null>(null);
  const [pages, setPages] = useState<PageMeta[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [pageDetail, setPageDetail] = useState<PageDetail | null>(null);

  useEffect(() => {
    api
      .getSharedPages(token)
      .then((list) => {
        setPages(list);
        setActivePageId((prev) => prev ?? list[0]?.id ?? null);
      })
      .catch(() => setPages([]));
  }, [token]);

  const activePage = pages.find((page) => page.id === activePageId) ?? null;

  useEffect(() => {
    if (!activePage || activePage.kind === "board") {
      setPageDetail(null);
      return;
    }
    let cancelled = false;
    api
      .getSharedPage(token, activePage.id)
      .then((detail) => !cancelled && setPageDetail(detail))
      .catch(() => !cancelled && setPageDetail(null));
    return () => {
      cancelled = true;
    };
  }, [token, activePage]);

  useEffect(() => {
    api
      .getSharedGraph(token)
      .then(setGraph)
      .catch((err) => setError((err as Error).message));
  }, [token]);

  useEffect(() => {
    if (!graph) return;
    api
      .getSharedTimeline(token, granularity)
      .then(setTimeline)
      .catch(() => setTimeline(null));
  }, [token, granularity, graph]);

  const nodes = graph?.nodes ?? [];
  const edges = graph?.edges ?? [];
  const layout = useMemo(() => computeLayout(nodes), [nodes]);
  const mainLineIds = useMemo(() => {
    const ids = new Set<string>();
    for (const path of graph?.main_paths ?? []) {
      for (const id of path.node_ids) ids.add(id);
    }
    return ids;
  }, [graph]);
  const mainLineOnly = mainLineIds.size > 0 && (layoutMode === "auto" || layoutMode === "collapsed");
  const emptySet = useMemo(() => new Set<string>(), []);
  const openNode = openId ? nodes.find((n) => n.id === openId) ?? null : null;

  if (error) {
    return (
      <div className="auth">
        <div className="auth-card">
          <h2 style={{ margin: 0 }}>无法打开分享</h2>
          <p className="muted">{error}</p>
          <p className="muted tiny">链接可能已被吊销或已过期，请联系项目负责人重新生成。</p>
        </div>
      </div>
    );
  }

  if (!graph) {
    return (
      <div className="board loading">
        <div className="spinner" />
        正在加载分享内容…
      </div>
    );
  }

  return (
    <div className="workspace">
      <div className="workspace-body">
        {activePage && activePage.kind !== "board" ? (
          pageDetail ? (
            activePage.kind === "doc" ? (
              <DocPage page={pageDetail} canEdit={false} readOnlyHint="只读分享" />
            ) : (
              <Suspense
                fallback={
                  <div className="board loading">
                    <div className="spinner" />
                    正在加载表格…
                  </div>
                }
              >
                <SheetPage page={pageDetail} canEdit={false} readOnlyHint="只读分享" />
              </Suspense>
            )
          ) : (
            <div className="board loading">
              <div className="spinner" />
              正在打开「{activePage.title}」…
            </div>
          )
        ) : (
        <div className="board">
      <header className="topbar">
        <h1 className="project-title">{graph.project.name}</h1>
        <span className="readonly-badge">只读分享</span>
        <span className="version-tag">v{graph.graph_version}</span>
        <div className="spacer" />
        <span className="muted tiny">
          {graph.project.start_date ?? "—"} ~ {graph.project.end_date ?? "—"}
        </span>
      </header>

      <div
        className={`split ${layoutMode}`}
        style={{ height: splitHeightStyle(layoutMode, splitRatio, autoHeight) }}
      >
        <Timeline
          data={timeline}
          granularity={granularity}
          onGranularity={setGranularity}
          lanes={nodes.filter((n) => n.node_type === "lane")}
          tasks={nodes.filter((n) => n.node_type === "task")}
          edges={edges}
          milestones={nodes.filter((n) => n.node_type === "milestone")}
          selectedId={selectedId}
          activeRange={bucketRange}
          onSelectRange={setBucketRange}
          onSelectTask={(id) => {
            setSelectedId(id);
            setOpenId(id);
          }}
          unscheduledCount={timeline?.unscheduled ?? 0}
          unscheduledTasks={nodes.filter((n) => n.node_type === "task" && !n.start_date)}
          unscheduledActive={false}
          onUnscheduledClick={noop}
          onReschedule={noop}
          canEdit={false}
          layoutMode={layoutMode}
          onLayoutMode={setLayoutMode}
          onAutoHeight={setAutoHeight}
          mainLineOnly={mainLineOnly}
          mainLineIds={mainLineIds}
          ganttMode={ganttMode}
          onGanttMode={setGanttMode}
          expanded={layoutMode === "full"}
        />
      </div>
      <div className="splitter" style={{ cursor: "default" }}>
        <span />
      </div>

      <div className="bottom">
        <GraphCanvas
          graph={graph}
          allNodes={nodes}
          boxes={layout.boxes}
          selectedId={selectedId}
          selectedIds={selectedId ? [selectedId] : []}
          selectedEdgeIds={[]}
          dimmed={emptySet}
          highlighted={emptySet}
          canEdit={false}
          onSelect={setSelectedId}
          onToggleSelect={setSelectedId}
          onOpen={setOpenId}
          onConnect={noop}
          onNestTask={noop}
          onTaskDrop={noop}
          onPersistPosition={noop}
          onAddLane={noop}
          onAddTask={noop}
          onRename={noop}
          onDelete={noop}
          onToggleCollapse={noop}
          onToggleStatus={noop}
          onSelectionChange={noop}
          onEdgeFocus={noop}
          focusRequest={null}
          members={graph.members}
          selectedCount={0}
          onBulkStatus={noop}
          onBulkAssignee={noop}
          onBulkClearDates={noop}
          onBulkDelete={noop}
          onBulkSavePath={noop}
          onClearSelection={noop}
          onNodesDeleted={noop}
          onEdgesDeleted={noop}
          onEdgeDelete={noop}
        />
        {openNode && (
          <DetailDrawer
            node={openNode}
            nodes={nodes}
            edges={edges}
            members={graph.members}
            activities={[] as Activity[]}
            canEdit={false}
            onPatch={noop}
            onDelete={noop}
            onEdgeType={noop}
            onEdgeLabel={noop}
            onUnnest={noop}
            onEdgeDelete={noop}
            onClose={() => setOpenId(null)}
          />
        )}
      </div>
        </div>
        )}
      </div>
      {pages.length > 1 && (
        <PageTabs
          pages={pages}
          activeId={activePageId}
          canEdit={false}
          onSelect={setActivePageId}
          onCreate={() => {}}
          onRename={() => {}}
          onDelete={() => {}}
          onMove={() => {}}
        />
      )}
    </div>
  );
}
