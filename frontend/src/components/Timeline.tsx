import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { GraphEdge, GraphNode, TimelineItem, TimelineResponse } from "../types";
import { diffDays, parseDate, shiftRange, toISODate, todayUTC } from "../utils/date";
import type { TimelineLayout } from "../utils/split";
import { buildTaskHierarchy, keepLaneIds, summarizeLane } from "../utils/timelineView";

type DragMode = "move" | "start" | "end";
/** 时间轴左右留白，避免首尾任务条贴边 */
const PAD_PX = 36;
/** 标签即每格代表的时间单位 */
const GRAIN_LABEL: Record<"month" | "week" | "day", string> = {
  month: "月",
  week: "周",
  day: "日",
};
const GRAIN_TITLE: Record<"month" | "week" | "day", string> = {
  month: "按月查看：每格一个月",
  week: "按周查看：每格一周",
  day: "按日查看：每格一天",
};

interface DragState {
  id: string;
  mode: DragMode;
  startX: number;
  baseStart: Date;
  baseEnd: Date;
  delta: number;
}

interface Props {
  data: TimelineResponse | null;
  granularity: "month" | "week" | "day";
  onGranularity: (g: "month" | "week" | "day") => void;
  lanes: GraphNode[];
  tasks: GraphNode[];
  edges: GraphEdge[];
  milestones: GraphNode[];
  selectedId: string | null;
  activeRange: { start: string; end: string } | null;
  onSelectRange: (range: { start: string; end: string } | null) => void;
  onSelectTask: (id: string) => void;
  unscheduledCount: number;
  unscheduledTasks: GraphNode[];
  unscheduledActive: boolean;
  onUnscheduledClick: () => void;
  onReschedule: (id: string, start: string, end: string) => void;
  canEdit: boolean;
  layoutMode: TimelineLayout;
  onLayoutMode: (mode: TimelineLayout) => void;
  /** 只显示主线上的任务（低高度视图） */
  mainLineOnly: boolean;
  mainLineIds: Set<string>;
  /** 甬道视图 = 满屏看任务明细；层级视图 = 满屏看 L1~L5 汇总 */
  ganttMode: "lane" | "hierarchy";
  onGanttMode: (mode: "lane" | "hierarchy") => void;
  /** 自适应高度时把测量值回传给外层 */
  onAutoHeight?: (height: number) => void;
  /** 是否已展开到满屏 */
  expanded: boolean;
}

export default function Timeline({
  data,
  granularity,
  onGranularity,
  lanes,
  tasks,
  edges,
  milestones,
  selectedId,
  activeRange,
  onSelectRange,
  onSelectTask,
  unscheduledCount,
  unscheduledTasks,
  unscheduledActive,
  onUnscheduledClick,
  onReschedule,
  layoutMode,
  onLayoutMode,
  onAutoHeight,
  mainLineOnly,
  mainLineIds,
  ganttMode,
  onGanttMode,
  expanded,
  canEdit,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [zoom, setZoom] = useState(1);
  const pxPerDay = (granularity === "month" ? 9 : granularity === "week" ? 26 : 48) * zoom;

  const rangeStart = parseDate(data?.range_start) ?? todayUTC();
  const rangeEnd = parseDate(data?.range_end) ?? todayUTC();
  const totalDays = Math.max(diffDays(rangeEnd, rangeStart) + 1, 1);
  const width = totalDays * pxPerDay;
  const gridWidth = width + PAD_PX * 2;

  const visibleItems = useMemo(() => {
    const items = data?.items ?? [];
    if (!mainLineOnly) return items;
    // 自动主线存的是列（lane）节点，手动主线可能直接选任务，两种都认
    return items.filter(
      (item) => mainLineIds.has(item.id) || (item.lane_id != null && mainLineIds.has(item.lane_id)),
    );
  }, [data, mainLineOnly, mainLineIds]);

  const itemsById = useMemo(() => new Map(visibleItems.map((item) => [item.id, item])), [visibleItems]);

  const laneRows = useMemo(() => {
    const byParent = new Map<string | null, GraphNode[]>();
    for (const lane of lanes) {
      const key = lane.parent_id ?? null;
      const list = byParent.get(key) ?? [];
      list.push(lane);
      byParent.set(key, list);
    }
    for (const list of byParent.values()) list.sort((a, b) => a.sort_key - b.sort_key);
    const rows: { lane: GraphNode; indent: number }[] = [];
    const walk = (parentId: string | null, indent: number) => {
      for (const lane of byParent.get(parentId) ?? []) {
        rows.push({ lane, indent });
        if (lane.meta?.collapsed !== true) walk(lane.id, indent + 1);
      }
    };
    walk(null, 0);
    if (!mainLineOnly && expanded) return rows;
    if (!mainLineOnly && !expanded) return rows.filter((row) => row.lane.depth === 1);
    const withItems = new Set<string>();
    for (const item of visibleItems) {
      if (item.lane_id) withItems.add(item.lane_id);
    }
    const keep = keepLaneIds(lanes, withItems);
    const filtered = rows.filter((row) => keep.has(row.lane.id));
    return expanded ? filtered : filtered.filter((row) => row.lane.depth === 1);
  }, [lanes, mainLineOnly, visibleItems, expanded]);

  type DisplayRow =
    | { kind: "lane"; lane: GraphNode; indent: number; level: number }
    | {
        kind: "task";
        task: GraphNode;
        item?: TimelineItem;
        indent: number;
        derived?: boolean;
        level: number;
      };

  const laneChildren = useMemo(() => {
    const map = new Map<string | null, GraphNode[]>();
    for (const lane of lanes) {
      const key = lane.parent_id ?? null;
      const list = map.get(key) ?? [];
      list.push(lane);
      map.set(key, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.sort_key - b.sort_key);
    return map;
  }, [lanes]);

  const hierarchy = useMemo(() => buildTaskHierarchy(tasks, lanes, edges), [tasks, lanes, edges]);

  const taskChildren = useMemo(() => {
    const map = new Map<string, GraphNode[]>();
    for (const task of tasks) {
      const parentId = hierarchy.parentOf.get(task.id);
      if (!parentId) continue;
      const list = map.get(parentId) ?? [];
      list.push(task);
      map.set(parentId, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.sort_key - b.sort_key);
    return map;
  }, [tasks, hierarchy]);

  const rootTasksByLane = useMemo(() => {
    const map = new Map<string, GraphNode[]>();
    for (const task of tasks) {
      if (hierarchy.parentOf.has(task.id)) continue;
      const laneId = hierarchy.laneOf.get(task.id);
      if (!laneId) continue;
      const list = map.get(laneId) ?? [];
      list.push(task);
      map.set(laneId, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.sort_key - b.sort_key);
    return map;
  }, [tasks, hierarchy]);

  /** 满屏：一个任务一行；甬道模式带列行，L1 模式只列任务并按层级缩进 */
  const displayRows = useMemo<DisplayRow[]>(() => {
    if (!expanded && ganttMode === "lane") {
      return laneRows.map(({ lane }) => ({
        kind: "lane" as const,
        lane,
        indent: 0,
        level: lane.depth,
      }));
    }
    const out: DisplayRow[] = [];
    const laneById = new Map(lanes.map((lane) => [lane.id, lane]));
    const cache = new Map<string, boolean>();
    const hasDated = (task: GraphNode): boolean => {
      if (cache.has(task.id)) return cache.get(task.id)!;
      const result =
        itemsById.has(task.id) || (taskChildren.get(task.id) ?? []).some((child) => hasDated(child));
      cache.set(task.id, result);
      return result;
    };
    const emitTask = (task: GraphNode, indent: number, withChildren = true) => {
      if (!hasDated(task)) return;
      out.push({
        kind: "task",
        task,
        item: itemsById.get(task.id),
        indent,
        derived: hierarchy.derived.has(task.id),
        level: laneById.get(hierarchy.laneOf.get(task.id) ?? "")?.depth ?? 1,
      });
      if (withChildren) {
        for (const child of taskChildren.get(task.id) ?? []) emitTask(child, indent + 1);
      }
    };

    if (ganttMode === "hierarchy") {
      const roots = tasks
        .filter((task) => !hierarchy.parentOf.has(task.id))
        .filter(
          (task) =>
            expanded ||
            (laneById.get(hierarchy.laneOf.get(task.id) ?? "")?.depth ?? 1) === 1,
        )
        .sort((a, b) => {
          const la = laneById.get(hierarchy.laneOf.get(a.id) ?? "");
          const lb = laneById.get(hierarchy.laneOf.get(b.id) ?? "");
          return (
            (la?.depth ?? 1) - (lb?.depth ?? 1) ||
            (la?.sort_key ?? 0) - (lb?.sort_key ?? 0) ||
            a.sort_key - b.sort_key
          );
        });
      for (const task of roots) emitTask(task, 0, expanded);
      return out;
    }

    const walk = (lane: GraphNode, indent: number) => {
      out.push({ kind: "lane", lane, indent, level: lane.depth });
      for (const task of rootTasksByLane.get(lane.id) ?? []) emitTask(task, indent + 1);
      for (const child of laneChildren.get(lane.id) ?? []) walk(child, indent + 1);
    };
    for (const root of laneChildren.get(null) ?? []) walk(root, root.depth - 1);
    return out;
  }, [
    expanded,
    ganttMode,
    laneRows,
    tasks,
    taskChildren,
    rootTasksByLane,
    itemsById,
    laneChildren,
    hierarchy,
    lanes,
  ]);

  useLayoutEffect(() => {
    if (layoutMode !== "auto" || !onAutoHeight) return;
    const measure = () => {
      const toolbarH = toolbarRef.current?.offsetHeight ?? 36;
      const contentH = scrollRef.current?.scrollHeight ?? 0;
      const max = Math.max(240, Math.round(window.innerHeight * 0.62));
      onAutoHeight(Math.min(Math.max(Math.ceil(toolbarH + contentH + 8), 160), max));
    };
    measure();
    const timer = window.setTimeout(measure, 30);
    window.addEventListener("resize", measure);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", measure);
    };
  }, [layoutMode, onAutoHeight, displayRows, granularity, ganttMode, data]);

  const today = todayUTC();
  const todayX = diffDays(today, rangeStart) * pxPerDay + PAD_PX;
  const showToday = todayX >= 0 && todayX <= width;
  const todayISO = toISODate(today);
  const isCurrent = (bucket: { start: string; end: string }) =>
    bucket.start <= todayISO && todayISO <= bucket.end;

  const xFor = (value: string) =>
    diffDays(parseDate(value) ?? rangeStart, rangeStart) * pxPerDay + PAD_PX;
  const spanDays = (start: string, end: string) =>
    diffDays(parseDate(end) ?? rangeStart, parseDate(start) ?? rangeStart) + 1;
  const wFor = (start: string, end: string) => Math.max(spanDays(start, end) * pxPerDay, 6);
  /** 层级越高（L1）进度条越粗，逐级变细 */
  const barHeightFor = (level: number) => Math.max(10, 26 - (level - 1) * 4);
  const barTopFor = (height: number) => (28 - height) / 2;

  const beginDrag = (
    event: React.MouseEvent<HTMLElement>,
    item: TimelineItem,
    mode: DragMode,
  ) => {
    if (!canEdit) return;
    event.preventDefault();
    const baseStart = parseDate(item.start) ?? rangeStart;
    const baseEnd = parseDate(item.end) ?? baseStart;
    const startX = event.clientX;
    setDrag({ id: item.id, mode, startX, baseStart, baseEnd, delta: 0 });

    const onMove = (moveEvent: MouseEvent) => {
      const delta = Math.round((moveEvent.clientX - startX) / pxPerDay);
      setDrag((prev) => (prev ? { ...prev, delta } : prev));
    };
    const onUp = (upEvent: MouseEvent) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setDrag(null);
      const delta = Math.round((upEvent.clientX - startX) / pxPerDay);
      if (Math.abs(upEvent.clientX - startX) <= 2) {
        onSelectTask(item.id);
        return;
      }
      if (delta === 0) return;
      const next = shiftRange(mode, baseStart, baseEnd, delta);
      onReschedule(item.id, toISODate(next.start), toISODate(next.end));
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <section className="timeline">
      <div className="timeline-toolbar" ref={toolbarRef}>
        <div className="seg">
          {(["month", "week", "day"] as const).map((g) => (
            <button
              key={g}
              className={granularity === g ? "active" : ""}
              onClick={() => onGranularity(g)}
              title={GRAIN_TITLE[g]}
            >
              {GRAIN_LABEL[g]}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="甘特图视角">
          <button
            className={ganttMode === "lane" ? "active" : ""}
            onClick={() => onGanttMode("lane")}
            title="甬道甘特：满屏后显示每列内部的任务"
          >
            甬道
          </button>
          <button
            className={ganttMode === "hierarchy" ? "active" : ""}
            onClick={() => onGanttMode("hierarchy")}
            title="层级甘特：满屏后显示 L1~L5 汇总与父子关系"
          >
            L1
          </button>
        </div>
        <span className="timeline-range">
          {data?.range_start ?? "—"} ~ {data?.range_end ?? "—"}
        </span>
        {mainLineOnly && (
          <span className="chip mainline-chip" title="当前高度只显示主线任务，切到「满屏」查看全部任务">
            仅主线
          </span>
        )}
        {activeRange && (
          <button className="chip active" onClick={() => onSelectRange(null)}>
            已筛选 {activeRange.start} ~ {activeRange.end} ✕
          </button>
        )}
        <div className="seg zoom-seg">
          <button onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}>−</button>
          <button onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <button onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}>＋</button>
        </div>
        <span className="spacer" />
        <button
          className={`chip unscheduled-chip ${unscheduledActive ? "active" : ""}`}
          onClick={onUnscheduledClick}
          title="点击查看未排期任务"
        >
          未排期 {unscheduledCount}
        </button>
        <div className="seg layout-seg" role="group" aria-label="时间轴高度">
          <button
            className={layoutMode === "collapsed" ? "active" : ""}
            onClick={() => onLayoutMode("collapsed")}
            title="收起时间轴，只留一条"
          >
            收
          </button>
          <button
            className={layoutMode === "auto" ? "active" : ""}
            onClick={() => onLayoutMode("auto")}
            title="自适应内容高度"
          >
            适
          </button>
          <button
            className={layoutMode === "full" ? "active" : ""}
            onClick={() => onLayoutMode("full")}
            title="时间轴铺满整个内容区"
          >
            满
          </button>
        </div>
      </div>

      <div className="timeline-scroll" ref={scrollRef}>
        <div className="timeline-inner" style={{ width: 170 + gridWidth }}>
          <div className="timeline-header">
            <div className="timeline-corner">
              {ganttMode === "hierarchy" ? "任务" : "阶段"}
            </div>
            <div className="timeline-head-bands" style={{ width: gridWidth }}>
              <div className="band band-1">
                <div className="band-spacer" style={{ width: PAD_PX }} />
                {(data?.buckets ?? []).map((bucket) => (
                  <div
                    key={bucket.key}
                    className={`band-cell ${isCurrent(bucket) ? "now" : ""}`}
                    style={{ width: wFor(bucket.start, bucket.end) }}
                    onClick={() => onSelectRange({ start: bucket.start, end: bucket.end })}
                    title={`${bucket.label} · ${bucket.total} 个任务`}
                  >
                    {bucket.label}
                    {bucket.total > 0 && (
                      <span className="band-badge">
                        {bucket.done}/{bucket.total}
                      </span>
                    )}
                  </div>
                ))}
                <div className="band-spacer" style={{ width: PAD_PX }} />
              </div>
              {granularity !== "day" && (
                <div className="band band-2">
                  <div className="band-spacer" style={{ width: PAD_PX }} />
                  {(data?.buckets ?? []).flatMap((bucket) =>
                    bucket.children.map((child) => (
                      <div
                        key={`${bucket.key}-${child.key}`}
                        className={`band-cell small ${
                          activeRange &&
                          activeRange.start === child.start &&
                          activeRange.end === child.end
                            ? "active"
                            : ""
                        } ${isCurrent(child) ? "now" : ""}`}
                        style={{ width: wFor(child.start, child.end) }}
                        onClick={() => onSelectRange({ start: child.start, end: child.end })}
                        title={`${child.label} · ${child.total} 个任务 / 完成 ${child.done}`}
                      >
                        {child.label}
                      </div>
                    )),
                  )}
                  <div className="band-spacer" style={{ width: PAD_PX }} />
                </div>
              )}
            </div>
          </div>

          <div className="timeline-body">
            <div className="timeline-labels">
              {ganttMode === "lane" && (
                <div className="timeline-label milestone-label">◆ 里程碑</div>
              )}
              {displayRows.map((row) => (
                <div
                  key={row.kind === "lane" ? row.lane.id : row.task.id}
                  className={`timeline-label ${expanded && row.indent > 0 ? "tree" : ""}`}
                  style={{ paddingLeft: 10 + row.indent * 16 }}
                >
                  {expanded && row.indent > 0 && (
                    <span className="tree-guide" style={{ width: row.indent * 16 }} aria-hidden="true" />
                  )}
                  <span
                    className="lane-dot"
                    style={{
                      background:
                        (row.kind === "lane" ? row.lane.color : row.item?.color) || "#4F86F7",
                    }}
                  />
                  {row.kind === "task" && row.derived && (
                    <span className="derived-mark" title="由连线关联到上级任务，作为其子任务展示">
                      ↳
                    </span>
                  )}
                  <span className="ellipsis">
                    {row.kind === "lane" ? row.lane.title : row.task.title}
                  </span>
                  {row.kind === "lane" && <span className="lane-count">L{row.lane.depth}</span>}
                </div>
              ))}
            </div>
            <div className="timeline-grid" style={{ width: gridWidth }}>
              {showToday && <div className="today-line" style={{ left: todayX }} />}
              {ganttMode === "lane" && (
                <div className="timeline-row milestone-row">
                  {milestones.map((node) => {
                    if (!node.start_date) return null;
                    const isStart = node.meta.role === "start";
                    return (
                      <button
                        key={node.id}
                        className={`milestone-mark ${isStart ? "start" : "end"} ${
                          selectedId === node.id ? "selected" : ""
                        }`}
                        style={{ left: xFor(node.start_date) }}
                        title={`${node.title} · ${node.start_date}`}
                        onClick={() => onSelectTask(node.id)}
                      >
                        {isStart ? "◆" : "◇"}
                        <span>{node.title}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {displayRows.map((row) => {
                if (row.kind === "lane") {
                  const summary = summarizeLane(lanes, visibleItems, row.lane.id);
                  return (
                    <div key={row.lane.id} className="timeline-row">
                      {summary && (
                        <button
                          className={`timeline-bar summary ${selectedId === row.lane.id ? "selected" : ""}`}
                          style={{
                            left: xFor(summary.start),
                            width: wFor(summary.start, summary.end),
                            background: row.lane.color ? `${row.lane.color}cc` : "#4F86F7cc",
                            height: barHeightFor(row.level),
                            top: barTopFor(barHeightFor(row.level)),
                          }}
                          title={`${row.lane.title} · ${summary.done}/${summary.total} 完成（点击查看该列）`}
                          onClick={() => onSelectTask(row.lane.id)}
                        >
                          <span className="ellipsis">
                            {summary.done}/{summary.total}
                          </span>
                        </button>
                      )}
                    </div>
                  );
                }
                const item = row.item;
                if (!item) {
                  return <div key={row.task.id} className="timeline-row" />;
                }
                const preview = drag?.id === item.id ? drag.delta : 0;
                const shiftStart = drag?.id === item.id && drag.mode !== "end" ? preview : 0;
                let barWidth = wFor(item.start, item.end);
                if (drag?.id === item.id) {
                  if (drag.mode === "start") barWidth = Math.max(barWidth - preview * pxPerDay, 6);
                  if (drag.mode === "end") barWidth = Math.max(barWidth + preview * pxPerDay, 6);
                }
                return (
                  <div key={item.id} className="timeline-row">
                    <button
                      className={`timeline-bar ${item.status === "done" ? "done" : ""} ${
                        selectedId === item.id ? "selected" : ""
                      } ${drag?.id === item.id ? "dragging" : ""}`}
                      style={{
                        left: xFor(item.start) + shiftStart * pxPerDay,
                        width: barWidth,
                        background: item.color ? `${item.color}cc` : "#4F86F7cc",
                        height: barHeightFor(row.level),
                        top: barTopFor(barHeightFor(row.level)),
                      }}
                      title={`${item.title} · ${item.start} ~ ${item.end}（拖拽改期）`}
                      onMouseDown={(event) => beginDrag(event, item, "move")}
                    >
                      <span
                        className="bar-resize left"
                        title="拖拽调整开始时间"
                        onMouseDown={(event) => {
                          event.stopPropagation();
                          beginDrag(event, item, "start");
                        }}
                      />
                      <span className="ellipsis">{item.title}</span>
                      <span
                        className="bar-resize right"
                        title="拖拽调整结束时间"
                        onMouseDown={(event) => {
                          event.stopPropagation();
                          beginDrag(event, item, "end");
                        }}
                      />
                    </button>
                  </div>
                );
              })}
              {displayRows.length === 0 && (
                <div className="timeline-empty">还没有列，先在下方画布新建一个列</div>
              )}
            </div>
          </div>
        </div>
      </div>

      {unscheduledActive && (
        <div className="unscheduled-panel">
          <div className="unscheduled-head">
            <strong>未排期任务（{unscheduledTasks.length}）</strong>
            <button className="icon-btn" onClick={onUnscheduledClick}>
              ✕
            </button>
          </div>
          <ul>
            {unscheduledTasks.map((task) => (
              <li key={task.id}>
                <button onClick={() => onSelectTask(task.id)}>
                  <span className="ellipsis">{task.title}</span>
                  <span className="muted tiny">补日期 →</span>
                </button>
              </li>
            ))}
            {unscheduledTasks.length === 0 && <li className="muted tiny">全部任务都已排期</li>}
          </ul>
        </div>
      )}
    </section>
  );
}
