import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, setBaseVersion } from "../api";
import DetailDrawer from "../components/DetailDrawer";
import GraphCanvas from "../components/GraphCanvas";
import NotificationBell from "../components/NotificationBell";
import Timeline from "../components/Timeline";
import type {
  Activity,
  BatchOp,
  BaselineDetail,
  BaselineMeta,
  EdgeType,
  GraphEdge,
  GraphNode,
  GraphResponse,
  Schedule,
  TimelineResponse,
} from "../types";
import { overlaps, parseDate } from "../utils/date";
import { computeLayout } from "../utils/layout";
import { isPresetLayout, splitHeightStyle, type TimelineLayout } from "../utils/split";
import { indentTarget, outdentTarget } from "../utils/tree";

interface Props {
  projectId: string;
  onExit: () => void;
  /** 从通知/邮件深链进来时，打开并定位到这个节点 */
  initialNodeId?: string | null;
}

interface HistoryEntry {
  undo: BatchOp[];
  redo: BatchOp[];
}

const CONNECT_TYPES: { value: EdgeType; label: string }[] = [
  { value: "flow", label: "流程关系" },
  { value: "ownership", label: "归属关系" },
  { value: "reference", label: "参考关系" },
];

function nodePayload(node: GraphNode) {
  return {
    id: node.id,
    node_type: node.node_type,
    title: node.title,
    description: node.description,
    parent_id: node.parent_id,
    start_date: node.start_date,
    end_date: node.end_date,
    status: node.status,
    priority: node.priority,
    assignee_id: node.assignee_id,
    color: node.color,
    progress: node.progress,
    pos_x: node.pos_x,
    pos_y: node.pos_y,
    meta: node.meta,
  };
}

function edgePayload(edge: GraphEdge) {
  return {
    id: edge.id,
    source_id: edge.source_id,
    target_id: edge.target_id,
    edge_type: edge.edge_type,
    flow_kind: edge.flow_kind,
    label: edge.label,
    style: edge.style,
  };
}

export default function BoardPage({ projectId, onExit, initialNodeId }: Props) {
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [timeline, setTimeline] = useState<TimelineResponse | null>(null);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [granularity, setGranularityState] = useState<"month" | "week" | "day">(() => {
    const saved = localStorage.getItem("pfb:granularity");
    return saved === "month" || saved === "day" ? saved : "week";
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [bucketRange, setBucketRange] = useState<{ start: string; end: string } | null>(null);
  const [unscheduledOnly, setUnscheduledOnly] = useState(false);
  const [connectType, setConnectType] = useState<EdgeType>("flow");
  const [focusPathId, setFocusPathId] = useState<string | null>(null);
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);
  const [syncState, setSyncState] = useState<"idle" | "busy" | "error">("idle");
  const [toast, setToast] = useState<{ text: string; kind: "error" | "ok" } | null>(null);
  const [splitRatio, setSplitRatioState] = useState(() => {
    const saved = Number(localStorage.getItem("pfb:split"));
    return saved >= 0.18 && saved <= 0.55 ? saved : 0.3;
  });
  const [layoutMode, setLayoutModeState] = useState<TimelineLayout>(() => {
    const saved = localStorage.getItem("pfb:splitMode");
    if (saved === "third") return "auto";
    if (isPresetLayout(saved as TimelineLayout)) return saved as TimelineLayout;
    const savedRatio = Number(localStorage.getItem("pfb:split"));
    return savedRatio >= 0.18 && savedRatio <= 0.55 ? "custom" : "auto";
  });
  const [autoHeight, setAutoHeight] = useState(320);
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [baselines, setBaselines] = useState<BaselineMeta[]>([]);
  const [baseline, setBaseline] = useState<BaselineDetail | null>(null);
  const [workdays, setWorkdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [holidays, setHolidays] = useState<string[]>([]);
  const [holidayDraft, setHolidayDraft] = useState("");
  const [ganttMode, setGanttModeState] = useState<"lane" | "hierarchy">(() =>
    localStorage.getItem("pfb:ganttMode") === "hierarchy" ? "hierarchy" : "lane",
  );
  const [past, setPast] = useState<HistoryEntry[]>([]);
  const [future, setFuture] = useState<HistoryEntry[]>([]);
  const [showMembers, setShowMembers] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [projectGone, setProjectGone] = useState<string | null>(null);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [focusRequest, setFocusRequest] = useState<{ id: string; token: number } | null>(null);
  const [assigneeFilter, setAssigneeFilter] = useState("all");
  const [pathDraft, setPathDraft] = useState<string | null>(null);
  const [shareLinks, setShareLinks] = useState<
    { id: string; url_path: string; expires_at: string | null }[]
  >([]);
  const [shareDays, setShareDays] = useState(30);
  const [memberEmail, setMemberEmail] = useState("");
  const [memberRole, setMemberRole] = useState("editor");
  const [settingsDraft, setSettingsDraft] = useState({ name: "", description: "", start_date: "", end_date: "" });
  const selectionRef = useRef<{ nodes: string[]; edges: string[] }>({ nodes: [], edges: [] });

  const canEdit = graph?.project.role !== "viewer";

  const setGranularity = useCallback((next: "month" | "week" | "day") => {
    setGranularityState(next);
    localStorage.setItem("pfb:granularity", next);
  }, []);

  const setSplitRatio = useCallback((next: number) => {
    setSplitRatioState(next);
    localStorage.setItem("pfb:split", String(next));
  }, []);

  const setLayoutMode = useCallback(
    (next: TimelineLayout) => {
      setLayoutModeState(next);
      if (next === "custom") localStorage.removeItem("pfb:splitMode");
      else localStorage.setItem("pfb:splitMode", next);
    },
    [],
  );

  const setGanttMode = useCallback((next: "lane" | "hierarchy") => {
    setGanttModeState(next);
    localStorage.setItem("pfb:ganttMode", next);
  }, []);

  const notify = useCallback((text: string, kind: "error" | "ok" = "ok") => {
    setToast({ text, kind });
    window.setTimeout(() => setToast(null), 3600);
  }, []);

  const reload = useCallback(async () => {
    try {
      setSyncState("busy");
      const next = await api.getGraph(projectId);
      setGraph(next);
      setBaseVersion(next.graph_version);
      setSyncState("idle");
    } catch (error) {
      setSyncState("error");
      const apiError = error as ApiError;
      if (apiError.code === "NOT_FOUND" || apiError.code === "FORBIDDEN") {
        setProjectGone(apiError.message);
      }
      fail(error);
    }
  }, [projectId, notify]);

  /** 统一的错误出口：项目没了/没权限时切到失效页，避免"僵尸画布"继续可点 */
  const fail = useCallback(
    (error: unknown) => {
      const apiError = error as ApiError;
      if (apiError?.code === "NOT_FOUND" || apiError?.code === "FORBIDDEN") {
        setProjectGone(apiError.message || "项目不存在或没有权限");
        return;
      }
      // 别人刚改过：提示并自动拉回最新版本，避免用旧数据继续覆盖
      if (apiError?.code === "CONFLICT") {
        notify("有人刚改过这个项目，已为你刷新到最新，请重试刚才的操作", "error");
        void reload();
        return;
      }
      notify(apiError?.message || (error as Error)?.message || "操作失败", "error");
    },
    [notify, reload],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  /** 关键路径：图变了就重算，顺带把工作日历同步到设置面板 */
  useEffect(() => {
    if (!graph) return;
    const calendar = graph.project.calendar ?? { workdays: [1, 2, 3, 4, 5], holidays: [] };
    if (calendar.workdays?.length) setWorkdays(calendar.workdays);
    setHolidays(calendar.holidays ?? []);
    let cancelled = false;
    api
      .getSchedule(projectId)
      .then((data) => !cancelled && setSchedule(data))
      .catch(() => !cancelled && setSchedule(null));
    api
      .listBaselines(projectId)
      .then((list) => !cancelled && setBaselines(list))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [graph, projectId]);

  /** 深链（通知/邮件）进来时，定位到指定节点并打开详情 */
  const deepLinkDone = useRef(false);
  useEffect(() => {
    if (!graph || !initialNodeId || deepLinkDone.current) return;
    const hit = graph.nodes.find((node) => node.id === initialNodeId);
    if (!hit) return;
    deepLinkDone.current = true;
    selectNode(hit.id);
    setOpenId(hit.id);
    setFocusRequest({ id: hit.id, token: Date.now() });
    // selectNode 是稳定引用，这里只在图加载后跑一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, initialNodeId]);

  useEffect(() => {
    let cancelled = false;
    api
      .getTimeline(projectId, granularity)
      .then((data) => !cancelled && setTimeline(data))
      .catch((error) => notify((error as Error).message, "error"));
    return () => {
      cancelled = true;
    };
  }, [projectId, granularity, graph?.graph_version, notify]);

  useEffect(() => {
    if (!openId) return;
    api
      .activities(projectId)
      .then(setActivities)
      .catch(() => setActivities([]));
  }, [projectId, openId, graph?.graph_version]);

  useEffect(() => {
    if (!showSettings) return;
    api
      .listShareLinks(projectId)
      .then((links) =>
        setShareLinks(
          links.map((link) => ({
            id: link.id,
            url_path: link.url_path,
            expires_at: link.expires_at,
          })),
        ),
      )
      .catch(() => setShareLinks([]));
  }, [showSettings, projectId]);

  const nodes = graph?.nodes ?? [];
  const edges = graph?.edges ?? [];

  const hiddenIds = useMemo(() => {
    const collapsed = nodes.filter((n) => n.meta?.collapsed === true);
    const set = new Set<string>();
    for (const lane of collapsed) {
      for (const node of nodes) {
        if (node.id !== lane.id && node.path.includes(lane.id)) set.add(node.id);
      }
    }
    return set;
  }, [nodes]);

  const visibleNodes = useMemo(() => nodes.filter((n) => !hiddenIds.has(n.id)), [nodes, hiddenIds]);
  const visibleEdges = useMemo(
    () => edges.filter((e) => !hiddenIds.has(e.source_id) && !hiddenIds.has(e.target_id)),
    [edges, hiddenIds],
  );

  const layout = useMemo(() => computeLayout(visibleNodes), [visibleNodes]);

  const dimmed = useMemo(() => {
    const set = new Set<string>();
    const keyword = search.trim().toLowerCase();
    const bucketStart = bucketRange ? parseDate(bucketRange.start) : null;
    const bucketEnd = bucketRange ? parseDate(bucketRange.end) : null;
    const focusPath = focusPathId
      ? graph?.main_paths.find((item) => item.id === focusPathId) ?? null
      : null;
    if (
      !keyword &&
      statusFilter === "all" &&
      !bucketStart &&
      !focusPath &&
      !unscheduledOnly &&
      assigneeFilter === "all"
    ) {
      return set;
    }
    for (const node of nodes) {
      let visible = true;
      if (keyword && !node.title.toLowerCase().includes(keyword)) visible = false;
      if (statusFilter !== "all" && node.node_type === "task" && node.status !== statusFilter) {
        visible = false;
      }
      if (assigneeFilter !== "all" && node.node_type === "task" && node.assignee_id !== assigneeFilter) {
        visible = false;
      }
      if (bucketStart && bucketEnd) {
        const start = parseDate(node.start_date);
        const end = parseDate(node.end_date ?? node.start_date);
        if (!start || !end || !overlaps(start, end, bucketStart, bucketEnd)) visible = false;
      }
      if (focusPath) {
        const inPath =
          focusPath.node_ids.includes(node.id) ||
          focusPath.node_ids.some((id) => node.path.includes(id));
        if (!inPath) visible = false;
      }
      if (unscheduledOnly && node.start_date) visible = false;
      if (!visible) set.add(node.id);
    }
    return set;
  }, [
    nodes,
    search,
    statusFilter,
    bucketRange,
    focusPathId,
    graph?.main_paths,
    unscheduledOnly,
    assigneeFilter,
  ]);

  const highlighted = useMemo(() => {
    if (!focusPathId) return new Set<string>();
    const path = graph?.main_paths.find((item) => item.id === focusPathId);
    return new Set(path?.node_ids ?? []);
  }, [focusPathId, graph?.main_paths]);

  const pushHistory = useCallback((entry: HistoryEntry) => {
    setPast((prev) => [...prev.slice(-49), entry]);
    setFuture([]);
  }, []);

  const runHistory = useCallback(
    async (direction: "undo" | "redo") => {
      if (direction === "undo" && past.length === 0) return;
      if (direction === "redo" && future.length === 0) return;
      const entry = direction === "undo" ? past[past.length - 1] : future[future.length - 1];
      const ops = direction === "undo" ? entry.undo : entry.redo;
      if (ops.length === 0) return;
      try {
        setSyncState("busy");
        await api.batch(projectId, ops);
        if (direction === "undo") {
          setPast((prev) => prev.slice(0, -1));
          setFuture((prev) => [...prev, entry]);
        } else {
          setFuture((prev) => prev.slice(0, -1));
          setPast((prev) => [...prev, entry]);
        }
        await reload();
      } catch (error) {
        fail(error);
      } finally {
        setSyncState("idle");
      }
    },
    [past, future, projectId, reload, notify],
  );

  const patchNode = useCallback(
    async (nodeId: string, patch: Record<string, unknown>) => {
      const node = nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const before: Record<string, unknown> = {};
      for (const key of Object.keys(patch)) {
        before[key] = (node as unknown as Record<string, unknown>)[key] ?? null;
      }
      try {
        setSyncState("busy");
        await api.updateNode(nodeId, patch);
        pushHistory({
          undo: [{ op: "node.update", node_id: nodeId, patch: before }],
          redo: [{ op: "node.update", node_id: nodeId, patch }],
        });
        await reload();
      } catch (error) {
        fail(error);
      } finally {
        setSyncState("idle");
      }
    },
    [nodes, pushHistory, reload, notify],
  );

  const addLane = useCallback(
    async (parentId: string | null) => {
      try {
        const created = await api.createNode(projectId, {
          node_type: "lane",
          title: parentId ? "新子列" : "新列",
          parent_id: parentId,
        });
        pushHistory({
          undo: [{ op: "node.delete", node_id: created.id }],
          redo: [{ op: "node.create", node: nodePayload(created) }],
        });
        setSelectedId(created.id);
        await reload();
      } catch (error) {
        fail(error);
      }
    },
    [projectId, pushHistory, reload, notify],
  );

  const addTask = useCallback(
    async (laneId: string) => {
      try {
        const created = await api.createNode(projectId, {
          node_type: "task",
          title: "新任务",
          parent_id: laneId,
        });
        pushHistory({
          undo: [{ op: "node.delete", node_id: created.id }],
          redo: [{ op: "node.create", node: nodePayload(created) }],
        });
        setSelectedId(created.id);
        setOpenId(created.id);
        await reload();
      } catch (error) {
        fail(error);
      }
    },
    [projectId, pushHistory, reload, notify],
  );

  const deleteNode = useCallback(
    async (nodeId: string) => {
      const node = nodes.find((n) => n.id === nodeId);
      if (!node || node.node_type === "milestone") return;
      if (!window.confirm(`确认删除「${node.title}」？其子节点与相关连线会一并删除（可 Ctrl+Z 撤销）。`)) return;
      const subtree = nodes.filter((n) => n.id !== nodeId && n.path.startsWith(node.path));
      const relatedEdges = edges.filter(
        (e) =>
          [nodeId, ...subtree.map((n) => n.id)].includes(e.source_id) ||
          [nodeId, ...subtree.map((n) => n.id)].includes(e.target_id),
      );
      try {
        await api.deleteNode(nodeId);
        pushHistory({
          undo: [
            { op: "node.restore", node_id: nodeId },
            ...relatedEdges.map((e) => ({ op: "edge.create" as const, edge: edgePayload(e) })),
          ],
          redo: [{ op: "node.delete", node_id: nodeId }],
        });
        setOpenId(null);
        await reload();
      } catch (error) {
        fail(error);
      }
    },
    [nodes, edges, pushHistory, reload, notify],
  );

  const taskDrop = useCallback(
    async (taskId: string, laneId: string, index: number) => {
      const node = nodes.find((n) => n.id === taskId);
      if (!node) return;
      const oldParent = node.parent_id;
      const oldIndex = nodes
        .filter((n) => n.parent_id === oldParent && n.node_type === "task")
        .sort((a, b) => a.sort_key - b.sort_key)
        .findIndex((n) => n.id === taskId);
      try {
        await api.moveNode(taskId, laneId, index);
        pushHistory({
          undo: [{ op: "node.move", node_id: taskId, parent_id: oldParent, index: Math.max(oldIndex, 0) }],
          redo: [{ op: "node.move", node_id: taskId, parent_id: laneId, index }],
        });
        await reload();
      } catch (error) {
        fail(error);
        await reload();
      }
    },
    [nodes, pushHistory, reload, notify],
  );

  const persistPosition = useCallback(
    async (nodeId: string, x: number, y: number) => {
      const node = nodes.find((n) => n.id === nodeId);
      const box = layout.boxes[nodeId];
      if (!node || !box) return;
      if (Math.abs(x - box.x) < 2 && Math.abs(y - box.y) < 2) return;
      await patchNode(nodeId, { pos_x: Math.round(x), pos_y: Math.round(y) });
    },
    [nodes, layout.boxes, patchNode],
  );

  const unscheduledTasks = useMemo(
    () =>
      nodes
        .filter((n) => n.node_type === "task" && !n.start_date)
        .sort((a, b) => a.title.localeCompare(b.title)),
    [nodes],
  );

  const pathBreaks = useMemo(() => {
    const flow = new Set(
      edges.filter((e) => e.edge_type === "flow").map((e) => `${e.source_id}>${e.target_id}`),
    );
    const titleOf = (id: string) => nodes.find((n) => n.id === id)?.title ?? "未知节点";
    const result: Record<string, string | null> = {};
    for (const path of graph?.main_paths ?? []) {
      let broken: string | null = null;
      for (let i = 0; i < path.node_ids.length - 1; i += 1) {
        if (!flow.has(`${path.node_ids[i]}>${path.node_ids[i + 1]}`)) {
          broken = titleOf(path.node_ids[i]);
          break;
        }
      }
      result[path.id] = broken;
    }
    return result;
  }, [edges, nodes, graph?.main_paths]);

  const toggleCollapse = useCallback(
    async (nodeId: string, collapsed: boolean) => {
      const node = nodes.find((n) => n.id === nodeId);
      if (!node) return;
      await patchNode(nodeId, { meta: { ...node.meta, collapsed } });
    },
    [nodes, patchNode],
  );

  const collapseAll = useCallback(
    async (collapsed: boolean) => {
      const ops = nodes
        .filter((n) => n.node_type === "lane")
        .map((n) => ({
          op: "node.update" as const,
          node_id: n.id,
          patch: { meta: { ...n.meta, collapsed } },
        }));
      if (ops.length === 0) return;
      try {
        await api.batch(projectId, ops);
        await reload();
      } catch (error) {
        fail(error);
      }
    },
    [nodes, projectId, reload, notify],
  );

  const resetLayout = useCallback(async () => {
    const ops = nodes
      .filter((n) => n.pos_x != null || n.pos_y != null)
      .map((n) => ({ op: "node.update" as const, node_id: n.id, patch: { pos_x: null, pos_y: null } }));
    if (ops.length === 0) {
      notify("当前已是自动布局");
      return;
    }
    try {
      await api.batch(projectId, ops);
      await reload();
      notify(`已整理 ${ops.length} 个节点`);
    } catch (error) {
      fail(error);
    }
  }, [nodes, projectId, reload, notify]);

  const reschedule = useCallback(
    async (nodeId: string, start: string, end: string) => {
      await patchNode(nodeId, { start_date: start, end_date: end });
    },
    [patchNode],
  );

  const changeEdgeLabel = useCallback(
    async (edgeId: string, label: string) => {
      try {
        await api.updateEdge(edgeId, { label: label || null });
        await reload();
      } catch (error) {
        fail(error);
      }
    },
    [reload, notify],
  );

  const saveSettings = useCallback(async () => {
    try {
      await api.updateProject(projectId, {
        name: settingsDraft.name.trim(),
        description: settingsDraft.description,
        start_date: settingsDraft.start_date || null,
        end_date: settingsDraft.end_date || null,
      });
      setShowSettings(false);
      await reload();
      notify("项目设置已保存");
    } catch (error) {
      fail(error);
    }
  }, [projectId, settingsDraft, reload, notify]);

  const saveCalendar = useCallback(async () => {
    try {
      await api.updateCalendar(projectId, { workdays: [...workdays].sort(), holidays });
      await reload();
      notify("工作日历已更新，关键路径已重算");
    } catch (error) {
      fail(error);
    }
  }, [projectId, workdays, holidays, reload, notify, fail]);

  const saveBaseline = useCallback(async () => {
    try {
      const created = await api.createBaseline(projectId);
      setBaselines((prev) => [created, ...prev]);
      notify(`基线「${created.name}」已保存（${created.count} 个任务）`);
    } catch (error) {
      fail(error);
    }
  }, [projectId, notify, fail]);

  const toggleBaseline = useCallback(
    async (baselineId?: string) => {
      try {
        if (baseline && (!baselineId || baseline.id === baselineId)) {
          setBaseline(null);
          return;
        }
        const target = baselineId ?? baselines[0]?.id;
        if (!target) {
          notify("还没有基线，先在项目设置里保存一条", "error");
          return;
        }
        const detail = await api.getBaseline(projectId, target);
        setBaseline(detail);
      } catch (error) {
        fail(error);
      }
    },
    [baseline, baselines, projectId, notify, fail],
  );

  const deleteProject = useCallback(async () => {
    try {
      await api.deleteProject(projectId);
      onExit();
    } catch (error) {
      fail(error);
      setDeleteArmed(false);
    }
  }, [projectId, onExit, notify]);

  const createShare = useCallback(async () => {
    try {
      const link = await api.createShareLink(projectId, shareDays || null);
      setShareLinks((prev) => [
        { id: link.id, url_path: link.url_path, expires_at: link.expires_at },
        ...prev,
      ]);
      const url = `${window.location.origin}${link.url_path}`;
      await navigator.clipboard.writeText(url).catch(() => undefined);
      notify("分享链接已生成并复制到剪贴板");
    } catch (error) {
      fail(error);
    }
  }, [projectId, shareDays, notify]);

  const revokeShare = useCallback(
    async (linkId: string) => {
      try {
        await api.revokeShareLink(linkId);
        setShareLinks((prev) => prev.filter((link) => link.id !== linkId));
        notify("分享链接已吊销");
      } catch (error) {
        fail(error);
      }
    },
    [notify],
  );

  const downloadExport = useCallback(
    async (format: "md" | "csv" | "json") => {
      try {
        const blob = await api.exportProject(projectId, format);
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `${graph?.project.name ?? "project"}.${format}`;
        anchor.click();
        URL.revokeObjectURL(url);
        notify(`已导出 .${format}`);
      } catch (error) {
        fail(error);
      }
    },
    [projectId, graph?.project.name, notify],
  );

  const importMarkdownFile = useCallback(
    async (file: File) => {
      const content = await file.text();
      try {
        const result = await api.importMarkdown(projectId, content);
        await reload();
        notify(`导入完成：${result.lanes} 个列、${result.tasks} 个任务`);
      } catch (error) {
        fail(error);
      }
    },
    [projectId, reload, notify],
  );

  const submitMember = useCallback(async () => {
    if (!memberEmail.trim()) return;
    try {
      await api.addMember(projectId, memberEmail.trim(), memberRole);
      setMemberEmail("");
      await reload();
      notify("成员已添加");
    } catch (error) {
      fail(error);
    }
  }, [projectId, memberEmail, memberRole, reload, notify]);

  const changeMemberRole = useCallback(
    async (userId: string, role: string) => {
      try {
        await api.updateMember(projectId, userId, role);
        await reload();
      } catch (error) {
        fail(error);
      }
    },
    [projectId, reload, notify],
  );

  const dropMember = useCallback(
    async (userId: string) => {
      try {
        await api.removeMember(projectId, userId);
        await reload();
      } catch (error) {
        fail(error);
      }
    },
    [projectId, reload, notify],
  );

  const applySelection = useCallback((nodeIds: string[], edgeIds: string[]) => {
    selectionRef.current = { nodes: nodeIds, edges: edgeIds };
    setSelectedNodeIds((prev) =>
      prev.length === nodeIds.length && prev.every((id, index) => id === nodeIds[index])
        ? prev
        : nodeIds,
    );
  }, []);

  const selectNode = useCallback((id: string | null) => {
    setSelectedId(id);
    setSelectedNodeIds(id ? [id] : []);
    setSelectedEdgeIds([]);
    selectionRef.current = { nodes: id ? [id] : [], edges: [] };
  }, []);

  const toggleSelect = useCallback((id: string) => {
    setSelectedNodeIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
      selectionRef.current = { nodes: next, edges: selectionRef.current.edges };
      return next;
    });
    setSelectedId(id);
  }, []);

  const bulkPatch = useCallback(
    async (patch: Record<string, unknown>, label: string) => {
      const ids = selectionRef.current.nodes;
      if (ids.length === 0) return;
      const inverse: BatchOp[] = ids.map((id) => {
        const node = nodes.find((n) => n.id === id);
        const before: Record<string, unknown> = {};
        for (const key of Object.keys(patch)) {
          before[key] = node ? ((node as unknown as Record<string, unknown>)[key] ?? null) : null;
        }
        return { op: "node.update", node_id: id, patch: before };
      });
      const ops: BatchOp[] = ids.map((id) => ({ op: "node.update", node_id: id, patch }));
      try {
        setSyncState("busy");
        await api.batch(projectId, ops);
        pushHistory({ undo: inverse, redo: ops });
        await reload();
        notify(`已将 ${ids.length} 项${label}`);
      } catch (error) {
        fail(error);
      } finally {
        setSyncState("idle");
      }
    },
    [nodes, projectId, pushHistory, reload, notify],
  );

  const bulkDelete = useCallback(async () => {
    const ids = selectionRef.current.nodes.filter((id) => {
      const node = nodes.find((n) => n.id === id);
      return node && node.node_type !== "milestone";
    });
    if (ids.length === 0) return;
    if (!window.confirm(`确认删除选中的 ${ids.length} 个节点？相关连线会一并删除（可 Ctrl+Z 撤销）。`)) {
      return;
    }
    const removedNodes = nodes.filter((n) => ids.includes(n.id));
    const removedEdges = edges.filter(
      (e) => ids.includes(e.source_id) || ids.includes(e.target_id),
    );
    try {
      await api.batch(
        projectId,
        ids.map((id) => ({ op: "node.delete" as const, node_id: id })),
      );
      pushHistory({
        undo: [
          ...ids.map((id) => ({ op: "node.restore" as const, node_id: id })),
          ...removedEdges.map((e) => ({ op: "edge.create" as const, edge: edgePayload(e) })),
        ],
        redo: ids.map((id) => ({ op: "node.delete" as const, node_id: id })),
      });
      setSelectedNodeIds([]);
      selectionRef.current = { nodes: [], edges: [] };
      await reload();
      notify(`已删除 ${removedNodes.length} 个节点`);
    } catch (error) {
      fail(error);
    }
  }, [nodes, edges, projectId, pushHistory, reload, notify]);

  const saveSelectionAsPath = useCallback(async () => {
    const ids = [...selectionRef.current.nodes];
    if (ids.length < 2) {
      notify("至少选中两个节点才能存为主线", "error");
      return;
    }
    setPathDraft(`主线 ${(graph?.main_paths.length ?? 0) + 1}`);
  }, [graph?.main_paths.length, notify]);

  const commitPathDraft = useCallback(async () => {
    const name = (pathDraft ?? "").trim();
    if (!name) return;
    const ids = [...selectionRef.current.nodes];
    const ordered = ids
      .map((id) => nodes.find((n) => n.id === id))
      .filter((n): n is GraphNode => Boolean(n))
      .sort((a, b) => a.depth - b.depth || a.sort_key - b.sort_key)
      .map((n) => n.id);
    try {
      await api.createMainPath(projectId, name, ordered);
      setPathDraft(null);
      await reload();
      notify(`已把 ${ordered.length} 个节点存为主线「${name}」`);
    } catch (error) {
      fail(error);
    }
  }, [pathDraft, nodes, projectId, reload, notify]);

  const nestTask = useCallback(
    async (taskId: string, parentTaskId: string) => {
      const node = nodes.find((n) => n.id === taskId);
      const parent = nodes.find((n) => n.id === parentTaskId);
      if (!node || !parent) return;
      if (node.id === parent.id) return;
      const oldParent = node.parent_id;
      const oldIndex = nodes
        .filter((n) => n.parent_id === oldParent && n.node_type === "task")
        .sort((a, b) => a.sort_key - b.sort_key)
        .findIndex((n) => n.id === taskId);
      try {
        await api.moveNode(taskId, parentTaskId, 0);
        pushHistory({
          undo: [
            { op: "node.move", node_id: taskId, parent_id: oldParent, index: Math.max(oldIndex, 0) },
          ],
          redo: [{ op: "node.move", node_id: taskId, parent_id: parentTaskId, index: 0 }],
        });
        await reload();
        notify(`「${node.title}」已成为「${parent.title}」的子任务`);
      } catch (error) {
        fail(error);
        await reload();
      }
    },
    [nodes, pushHistory, reload, notify],
  );

  const moveToTarget = useCallback(
    async (nodeId: string, parentId: string | null, index: number, label: string) => {
      const node = nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const oldParent = node.parent_id;
      const oldIndex = nodes
        .filter((n) => (n.parent_id ?? null) === (oldParent ?? null))
        .sort((a, b) => a.sort_key - b.sort_key)
        .findIndex((n) => n.id === nodeId);
      try {
        await api.moveNode(nodeId, parentId, index);
        pushHistory({
          undo: [
            {
              op: "node.move",
              node_id: nodeId,
              parent_id: oldParent,
              index: Math.max(oldIndex, 0),
            },
          ],
          redo: [{ op: "node.move", node_id: nodeId, parent_id: parentId, index }],
        });
        await reload();
        notify(label);
      } catch (error) {
        fail(error);
        await reload();
      }
    },
    [nodes, pushHistory, reload, notify],
  );

  const unnestTask = useCallback(
    async (taskId: string) => {
      const node = nodes.find((n) => n.id === taskId);
      const parent = node?.parent_id ? nodes.find((n) => n.id === node.parent_id) : null;
      if (!node || !parent || parent.node_type !== "task") return;
      const target = parent.parent_id;
      const oldIndex = nodes
        .filter((n) => n.parent_id === node.parent_id && n.node_type === "task")
        .sort((a, b) => a.sort_key - b.sort_key)
        .findIndex((n) => n.id === taskId);
      try {
        await api.moveNode(taskId, target, 999);
        pushHistory({
          undo: [
            { op: "node.move", node_id: taskId, parent_id: node.parent_id, index: Math.max(oldIndex, 0) },
          ],
          redo: [{ op: "node.move", node_id: taskId, parent_id: target, index: 999 }],
        });
        await reload();
        notify(`「${node.title}」已提升一级`);
      } catch (error) {
        fail(error);
      }
    },
    [nodes, pushHistory, reload, notify],
  );

  const connectNodes = useCallback(
    async (sourceId: string, targetId: string) => {
      try {
        const created = (await api.createEdge(projectId, {
          source_id: sourceId,
          target_id: targetId,
          edge_type: connectType,
        })) as GraphEdge;
        pushHistory({
          undo: [{ op: "edge.delete", edge_id: created.id }],
          redo: [{ op: "edge.create", edge: edgePayload(created) }],
        });
        await reload();
      } catch (error) {
        const message = error instanceof ApiError ? error.message : (error as Error).message;
        notify(message, "error");
        await reload();
      }
    },
    [projectId, connectType, pushHistory, reload, notify],
  );

  const changeEdgeType = useCallback(
    async (edgeId: string, type: string) => {
      const edge = edges.find((e) => e.id === edgeId);
      if (!edge) return;
      try {
        await api.updateEdge(edgeId, { edge_type: type });
        await reload();
      } catch (error) {
        fail(error);
      }
    },
    [edges, reload, notify],
  );

  const deleteEdge = useCallback(
    async (edgeId: string) => {
      const edge = edges.find((e) => e.id === edgeId);
      if (!edge) return;
      try {
        await api.deleteEdge(edgeId);
        setSelectedEdgeIds((prev) => prev.filter((id) => id !== edgeId));
        pushHistory({
          undo: [{ op: "edge.create", edge: edgePayload(edge) }],
          redo: [{ op: "edge.delete", edge_id: edgeId }],
        });
        await reload();
      } catch (error) {
        fail(error);
      }
    },
    [edges, pushHistory, reload, notify],
  );

  const createAutoPath = useCallback(async () => {
    try {
      await api.autoMainPath(projectId);
      await reload();
      notify("已生成自动主线");
    } catch (error) {
      fail(error);
    }
  }, [projectId, reload, notify]);

  const deletePath = useCallback(
    async (pathId: string) => {
      try {
        await api.deleteMainPath(pathId);
        if (focusPathId === pathId) setFocusPathId(null);
        await reload();
      } catch (error) {
        fail(error);
      }
    },
    [projectId, focusPathId, reload, notify],
  );

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if (typing) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        void runHistory(event.shiftKey ? "redo" : "undo");
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        const { nodes: selectedNodes, edges: selectedEdges } = selectionRef.current;
        if (selectedEdges.length > 0) {
          event.preventDefault();
          selectedEdges.forEach((id) => void deleteEdge(id));
        } else if (selectedNodes.length > 1) {
          event.preventDefault();
          void bulkDelete();
        } else if (selectedNodes.length === 1) {
          event.preventDefault();
          void deleteNode(selectedNodes[0]);
        }
      }
      if (event.key === "Enter") {
        const { nodes: selectedNodes } = selectionRef.current;
        if (selectedNodes.length === 1) {
          const node = nodes.find((n) => n.id === selectedNodes[0]);
          if (node && node.node_type === "lane") {
            event.preventDefault();
            void addTask(node.id);
          }
        }
      }
      if (event.key === "Tab") {
        const { nodes: selectedNodes } = selectionRef.current;
        if (selectedNodes.length !== 1) return;
        const node = nodes.find((n) => n.id === selectedNodes[0]);
        if (!node) return;
        event.preventDefault();
        if (event.shiftKey) {
          const target = outdentTarget(node, nodes);
          if (!target) {
            notify("已经在最外层，无法再提升", "error");
            return;
          }
          void moveToTarget(node.id, target.parentId, target.index, `「${node.title}」已提升一级`);
          return;
        }
        const target = indentTarget(node, nodes);
        if (!target) {
          notify("上方没有可缩进到的兄弟节点", "error");
          return;
        }
        const parent = nodes.find((n) => n.id === target.parentId);
        void moveToTarget(
          node.id,
          target.parentId,
          target.index,
          `「${node.title}」已缩进到「${parent?.title ?? ""}」下`,
        );
      }
      if (event.key === "Escape") {
        setOpenId(null);
        setFocusPathId(null);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [runHistory, deleteEdge, deleteNode, bulkDelete, nodes, addTask, moveToTarget, notify]);

  const startResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const startY = event.clientY;
    const startRatio = splitRatio;
    const onMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientY - startY;
      const next = Math.min(0.55, Math.max(0.18, startRatio + delta / window.innerHeight));
      if (layoutMode !== "custom") setLayoutMode("custom");
      setSplitRatio(next);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const openNode = openId ? nodes.find((n) => n.id === openId) ?? null : null;
  const lanes = nodes.filter((n) => n.node_type === "lane");
  const mainLineIds = useMemo(() => {
    const ids = new Set<string>();
    for (const path of graph?.main_paths ?? []) {
      for (const id of path.node_ids) ids.add(id);
    }
    return ids;
  }, [graph]);
  /** 低高度只看主线，满屏才展开全部任务 */
  const mainLineOnly = useMemo(() => {
    if (mainLineIds.size === 0) return false;
    if (layoutMode === "full") return false;
    if (layoutMode === "auto" || layoutMode === "collapsed") return true;
    return splitRatio <= 0.38;
  }, [layoutMode, splitRatio, mainLineIds]);

  if (projectGone) {
    return (
      <div className="board loading">
        <div className="auth-card">
          <h2 style={{ margin: 0 }}>无法继续编辑这个项目</h2>
          <p className="muted">{projectGone}</p>
          <p className="muted tiny">
            可能是其他成员删除了它，或者你的权限被收回了。你在这里的改动不会保存。
          </p>
          <button className="primary-btn" onClick={onExit}>
            返回项目列表
          </button>
        </div>
      </div>
    );
  }

  if (!graph) {
    return (
      <div className="board loading">
        <div className="spinner" />
        正在加载画布…
      </div>
    );
  }

  return (
    <div className="board">
      <header className="topbar">
        <button className="ghost-btn" onClick={onExit}>
          ← 项目
        </button>
        <h1 className="project-title">{graph.project.name}</h1>
        <span className="version-tag">v{graph.graph_version}</span>
        <span className={`sync ${syncState}`}>
          {syncState === "busy" ? "同步中…" : syncState === "error" ? "同步失败" : "已保存"}
        </span>
        <div className="spacer" />
        <input
          className="search"
          placeholder="搜索任务 / 列（Enter 定位）"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            const keyword = search.trim().toLowerCase();
            if (!keyword) return;
            const hit = nodes.find((n) => n.title.toLowerCase().includes(keyword));
            if (!hit) {
              notify("没有匹配的节点", "error");
              return;
            }
            selectNode(hit.id);
            setFocusRequest({ id: hit.id, token: Date.now() });
          }}
        />
        <select value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)}>
          <option value="all">全部负责人</option>
          {graph.members.map((member) => (
            <option key={member.user_id} value={member.user_id}>
              {member.display_name}
            </option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="all">全部状态</option>
          <option value="todo">未开始</option>
          <option value="doing">进行中</option>
          <option value="blocked">受阻</option>
          <option value="done">已完成</option>
        </select>
        <select
          value={connectType}
          onChange={(e) => setConnectType(e.target.value as EdgeType)}
          title="拖拽连线时创建的线型"
        >
          {CONNECT_TYPES.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
        <button
          className="icon-btn"
          disabled={past.length === 0}
          onClick={() => void runHistory("undo")}
          title="撤销（Ctrl+Z）"
        >
          ↶
        </button>
        <button
          className="icon-btn"
          disabled={future.length === 0}
          onClick={() => void runHistory("redo")}
          title="重做（Ctrl+Shift+Z）"
        >
          ↷
        </button>
        <button
          className="icon-btn"
          title="全局搜索（Ctrl / ⌘ + K）"
          onClick={() => window.dispatchEvent(new Event("pfb:open-palette"))}
        >
          ⌘K
        </button>
        <NotificationBell />
      </header>

      <div className="main-paths">
        <span className="mp-label">主线</span>
        {graph.main_paths.map((path) => (
          <div
            key={path.id}
            className={`mp-chip ${focusPathId === path.id ? "active" : ""}`}
            style={{ borderColor: path.color, color: focusPathId === path.id ? "var(--on-color)" : path.color, background: focusPathId === path.id ? path.color : "transparent" }}
          >
            <button onClick={() => setFocusPathId(focusPathId === path.id ? null : path.id)}>
              {path.name}
              <span className="mp-count">{path.node_ids.length}</span>
              {pathBreaks[path.id] && (
                <span className="mp-broken" title={`主线在「${pathBreaks[path.id]}」后断开`}>
                  ⚠
                </span>
              )}
            </button>
            {canEdit && (
              <button className="mp-close" onClick={() => void deletePath(path.id)} title="删除主线">
                ✕
              </button>
            )}
          </div>
        ))}
        <button
          className="ghost-btn sm"
          onClick={() => void createAutoPath()}
          disabled={!canEdit}
          title="生成自动主线（立项 → 结束的最长路径）"
        >
          ＋ 主线
        </button>
        <button className="ghost-btn sm" onClick={() => void addLane(null)} disabled={!canEdit}>
          ＋ 列
        </button>
        <span className="spacer" />
        <span className="toolbar-icons">
        <button className="icon-btn" onClick={() => void collapseAll(true)} disabled={!canEdit} title="折叠全部列">
          折叠
        </button>
        <button className="icon-btn" onClick={() => void collapseAll(false)} disabled={!canEdit} title="展开全部列">
          展开
        </button>
        <button className="icon-btn" onClick={() => void resetLayout()} disabled={!canEdit} title="整理布局（清空手动坐标）">
          整理
        </button>
        <button
          className="icon-btn"
          title="项目设置"
          onClick={() => {
            setSettingsDraft({
              name: graph.project.name,
              description: graph.project.description,
              start_date: graph.project.start_date ?? "",
              end_date: graph.project.end_date ?? "",
            });
            setShowSettings(true);
          }}
        >
          设置
        </button>
        <button className="icon-btn" onClick={() => setShowMembers(true)} title="项目成员">
          成员 {graph.members.length}
        </button>
        </span>
      </div>

      <div
        className={`split ${layoutMode}`}
        style={{ height: splitHeightStyle(layoutMode, splitRatio, autoHeight) }}
      >
        <Timeline
          data={timeline}
          granularity={granularity}
          onGranularity={setGranularity}
          lanes={lanes}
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
          unscheduledTasks={unscheduledTasks}
          unscheduledActive={unscheduledOnly}
          onUnscheduledClick={() => setUnscheduledOnly((prev) => !prev)}
          onReschedule={(id, start, end) => void reschedule(id, start, end)}
          canEdit={!!canEdit}
          layoutMode={layoutMode}
          onLayoutMode={setLayoutMode}
          onAutoHeight={setAutoHeight}
          mainLineOnly={mainLineOnly}
          mainLineIds={mainLineIds}
          ganttMode={ganttMode}
          onGanttMode={setGanttMode}
          expanded={layoutMode === "full"}
          schedule={schedule}
          baseline={baseline}
          comparingBaseline={!!baseline}
          baselineLabel={baseline?.name ?? baselines[0]?.name ?? null}
          onToggleBaseline={() => void toggleBaseline()}
        />
      </div>
      <div className="splitter" onMouseDown={startResize} title="拖拽调整上下比例">
        <span />
      </div>

      <div className="bottom">
        <GraphCanvas
          graph={{ ...graph, nodes: visibleNodes, edges: visibleEdges }}
          allNodes={nodes}
          boxes={layout.boxes}
          selectedId={selectedId}
          selectedIds={selectedNodeIds}
          selectedEdgeIds={selectedEdgeIds}
          dimmed={dimmed}
          highlighted={highlighted}
          canEdit={!!canEdit}
          onSelect={selectNode}
          onToggleSelect={toggleSelect}
          onOpen={setOpenId}
          onConnect={(s, t) => void connectNodes(s, t)}
          onTaskDrop={(taskId, laneId, index) => void taskDrop(taskId, laneId, index)}
          onNestTask={(taskId, parentTaskId) => void nestTask(taskId, parentTaskId)}
          onPersistPosition={(id, x, y) => void persistPosition(id, x, y)}
          onAddLane={(parentId) => void addLane(parentId)}
          onAddTask={(laneId) => void addTask(laneId)}
          onRename={(id, title) => void patchNode(id, { title })}
          onDelete={(id) => void deleteNode(id)}
          onToggleCollapse={(id, collapsed) => void toggleCollapse(id, collapsed)}
          onToggleStatus={(id, status) => void patchNode(id, { status })}
          onSelectionChange={(nodeIds, edgeIds) => {
            applySelection(nodeIds, edgeIds);
          }}
          onEdgeFocus={(edgeId) => {
            const ids = edgeId ? [edgeId] : [];
            selectionRef.current = { nodes: [], edges: ids };
            setSelectedId(null);
            setSelectedNodeIds([]);
            setSelectedEdgeIds(ids);
          }}
          focusRequest={focusRequest}
          members={graph.members}
          selectedCount={selectedNodeIds.length}
          onBulkStatus={(status) => void bulkPatch({ status }, "状态已批量更新")}
          onBulkAssignee={(assigneeId) =>
            void bulkPatch({ assignee_id: assigneeId }, "负责人已批量更新")
          }
          onBulkClearDates={() =>
            void bulkPatch({ start_date: null, end_date: null }, "已置为未排期")
          }
          onBulkDelete={() => void bulkDelete()}
          onBulkSavePath={() => void saveSelectionAsPath()}
          onClearSelection={() => {
            setSelectedNodeIds([]);
            selectionRef.current = { nodes: [], edges: [] };
          }}
          onNodesDeleted={(ids) => ids.forEach((id) => void deleteNode(id))}
          onEdgesDeleted={(ids) => ids.forEach((id) => void deleteEdge(id))}
          onEdgeDelete={(id) => void deleteEdge(id)}
        />
        {selectedEdgeIds.length > 0 && (
          <div className="edge-actions">
            <span className="muted tiny">已选中 {selectedEdgeIds.length} 条连线</span>
            <button
              className="primary-btn sm"
              onClick={() => selectedEdgeIds.forEach((id) => void deleteEdge(id))}
            >
              删除连线
            </button>
            <button
              className="ghost-btn sm"
              onClick={() => {
                setSelectedEdgeIds([]);
                selectionRef.current = { nodes: selectionRef.current.nodes, edges: [] };
              }}
            >
              取消
            </button>
          </div>
        )}
        {canEdit && lanes.length === 0 && (
          <div className="empty-canvas">
            <p className="muted">这个项目还没有任何列</p>
            <button className="primary-btn" onClick={() => void addLane(null)}>
              ＋ 新建第一个列
            </button>
          </div>
        )}
        {openNode && (
          <DetailDrawer
            node={openNode}
            nodes={nodes}
            edges={edges}
            members={graph.members}
            activities={activities}
            canEdit={!!canEdit}
            onPatch={(patch) => void patchNode(openNode.id, patch)}
            onDelete={() => void deleteNode(openNode.id)}
            onEdgeType={(edgeId, type) => void changeEdgeType(edgeId, type)}
            onEdgeLabel={(edgeId, label) => void changeEdgeLabel(edgeId, label)}
            onUnnest={() => void unnestTask(openNode.id)}
            onEdgeDelete={(edgeId) => void deleteEdge(edgeId)}
            onClose={() => setOpenId(null)}
          />
        )}
      </div>

      {pathDraft !== null && (
        <div className="modal-mask" onClick={() => setPathDraft(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <header className="modal-head">
              <h3>把选中的 {selectedNodeIds.length} 个节点存为主线</h3>
              <button className="icon-btn" onClick={() => setPathDraft(null)}>
                ✕
              </button>
            </header>
            <label className="field">
              <span>主线名称</span>
              <input
                autoFocus
                value={pathDraft}
                onChange={(event) => setPathDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void commitPathDraft();
                }}
              />
            </label>
            <p className="muted tiny">节点会按层级与顺序排列保存，之后可在顶部胶囊里聚焦。</p>
            <div className="modal-actions">
              <button className="primary-btn" onClick={() => void commitPathDraft()}>
                保存主线
              </button>
            </div>
          </div>
        </div>
      )}

      {showMembers && (
        <div className="modal-mask" onClick={() => setShowMembers(false)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <header className="modal-head">
              <h3>项目成员</h3>
              <button className="icon-btn" onClick={() => setShowMembers(false)}>
                ✕
              </button>
            </header>
            <ul className="member-list">
              {graph.members.map((member) => (
                <li key={member.user_id}>
                  <span className="avatar" style={{ background: member.avatar_color }}>
                    {member.display_name.slice(0, 1)}
                  </span>
                  <div className="member-info">
                    <strong>{member.display_name}</strong>
                    <span className="muted tiny">{member.email}</span>
                  </div>
                  <select
                    value={member.role}
                    disabled={!canEdit}
                    onChange={(event) => void changeMemberRole(member.user_id, event.target.value)}
                  >
                    <option value="owner">Owner</option>
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                  </select>
                  {canEdit && (
                    <button
                      className="icon-btn danger"
                      title="移除成员"
                      onClick={() => void dropMember(member.user_id)}
                    >
                      ✕
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {canEdit && (
              <div className="member-add">
                <input
                  placeholder="对方注册邮箱"
                  value={memberEmail}
                  onChange={(event) => setMemberEmail(event.target.value)}
                />
                <select value={memberRole} onChange={(event) => setMemberRole(event.target.value)}>
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                  <option value="owner">Owner</option>
                </select>
                <button className="ghost-btn" onClick={() => void submitMember()}>
                  添加
                </button>
              </div>
            )}
            <p className="muted tiny">被邀请人需要先自行注册账号；项目至少保留一名 Owner。</p>
          </div>
        </div>
      )}

      {showSettings && (
        <div className="modal-mask" onClick={() => setShowSettings(false)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <header className="modal-head">
              <h3>项目设置</h3>
              <button className="icon-btn" onClick={() => setShowSettings(false)}>
                ✕
              </button>
            </header>
            <label className="field">
              <span>项目名称</span>
              <input
                value={settingsDraft.name}
                onChange={(event) => setSettingsDraft({ ...settingsDraft, name: event.target.value })}
              />
            </label>
            <label className="field">
              <span>描述</span>
              <textarea
                rows={3}
                value={settingsDraft.description}
                onChange={(event) =>
                  setSettingsDraft({ ...settingsDraft, description: event.target.value })
                }
              />
            </label>
            <div className="field-row">
              <label className="field">
                <span>开始</span>
                <input
                  type="date"
                  value={settingsDraft.start_date}
                  onChange={(event) =>
                    setSettingsDraft({ ...settingsDraft, start_date: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>结束</span>
                <input
                  type="date"
                  value={settingsDraft.end_date}
                  onChange={(event) =>
                    setSettingsDraft({ ...settingsDraft, end_date: event.target.value })
                  }
                />
              </label>
            </div>
            <div className="modal-actions">
              <button className="primary-btn" onClick={() => void saveSettings()} disabled={!canEdit}>
                保存
              </button>
              <button
                className="ghost-btn"
                onClick={async () => {
                  try {
                    await api.archive(projectId, !graph.project.archived_at);
                    await reload();
                    notify(graph.project.archived_at ? "已取消归档" : "项目已归档（只读）");
                  } catch (error) {
                    fail(error);
                  }
                }}
              >
                {graph.project.archived_at ? "取消归档" : "归档项目"}
              </button>
              {graph.project.role === "owner" && (
                <button
                  className={`ghost-btn ${deleteArmed ? "danger-solid" : ""}`}
                  onClick={() => {
                    if (deleteArmed) {
                      void deleteProject();
                      return;
                    }
                    setDeleteArmed(true);
                    window.setTimeout(() => setDeleteArmed(false), 5000);
                  }}
                >
                  {deleteArmed ? "确认删除（不可恢复）" : "删除项目"}
                </button>
              )}
            </div>

            <div className="share-block">
              <h4>工作日历</h4>
              <p className="muted tiny">工期、浮动时间和关键路径都按工作日折算；周末和节假日不计入。</p>
              <div className="workday-row">
                {["一", "二", "三", "四", "五", "六", "日"].map((label, index) => {
                  const value = index + 1;
                  const on = workdays.includes(value);
                  return (
                    <button
                      key={value}
                      type="button"
                      className={`workday-chip ${on ? "on" : ""}`}
                      disabled={!canEdit}
                      onClick={() =>
                        setWorkdays((prev) =>
                          on ? prev.filter((day) => day !== value) : [...prev, value],
                        )
                      }
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <div className="holiday-row">
                <input
                  type="date"
                  value={holidayDraft}
                  disabled={!canEdit}
                  onChange={(event) => setHolidayDraft(event.target.value)}
                />
                <button
                  className="ghost-btn sm"
                  disabled={!canEdit || !holidayDraft}
                  onClick={() => {
                    setHolidays((prev) => Array.from(new Set([...prev, holidayDraft])).sort());
                    setHolidayDraft("");
                  }}
                >
                  加节假日
                </button>
                {canEdit && (
                  <button className="primary-btn sm" onClick={() => void saveCalendar()}>
                    保存日历
                  </button>
                )}
              </div>
              <div className="holiday-list">
                {holidays.map((day) => (
                  <span key={day} className="holiday-tag">
                    {day.slice(5)}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => setHolidays((prev) => prev.filter((item) => item !== day))}
                        title="移除"
                      >
                        ✕
                      </button>
                    )}
                  </span>
                ))}
                {holidays.length === 0 && <span className="muted tiny">没有额外节假日</span>}
              </div>
            </div>

            <div className="share-block">
              <h4>基线</h4>
              <p className="muted tiny">
                保存当前排期作为基线，之后就能在时间轴上对比「计划 vs 实际」，看哪些任务被拖了。
              </p>
              {canEdit && (
                <button className="ghost-btn sm" onClick={() => void saveBaseline()}>
                  保存当前为基线
                </button>
              )}
              <ul className="share-list">
                {baselines.map((item) => (
                  <li key={item.id}>
                    <span className="ellipsis">
                      {item.name} · {item.count} 项
                    </span>
                    <span className="muted tiny">{item.created_at.slice(5, 10)}</span>
                    <button className="ghost-btn sm" onClick={() => void toggleBaseline(item.id)}>
                      {baseline?.id === item.id ? "隐藏" : "对比"}
                    </button>
                    {canEdit && (
                      <button
                        className="icon-btn danger"
                        title="删除基线"
                        onClick={async () => {
                          try {
                            await api.deleteBaseline(projectId, item.id);
                            setBaselines((prev) => prev.filter((row) => row.id !== item.id));
                            if (baseline?.id === item.id) setBaseline(null);
                          } catch (error) {
                            fail(error);
                          }
                        }}
                      >
                        ✕
                      </button>
                    )}
                  </li>
                ))}
                {baselines.length === 0 && <li className="muted tiny">还没有基线</li>}
              </ul>
            </div>

            <div className="share-block">
              <h4>只读分享</h4>
              <p className="muted tiny">
                拿到链接的人无需登录即可查看画布与时间轴，只能看不能改；链接可随时吊销。
              </p>
              {canEdit && (
                <div className="share-create">
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={shareDays}
                    onChange={(event) => setShareDays(Number(event.target.value))}
                  />
                  <span className="muted tiny">天后过期</span>
                  <button className="ghost-btn sm" onClick={() => void createShare()}>
                    生成链接
                  </button>
                </div>
              )}
              <ul className="share-list">
                {shareLinks.map((link) => (
                  <li key={link.id}>
                    <span className="ellipsis">
                      {window.location.origin}
                      {link.url_path}
                    </span>
                    <span className="muted tiny">
                      {link.expires_at ? `${link.expires_at.slice(0, 10)} 到期` : "永久"}
                    </span>
                    <button
                      className="ghost-btn sm"
                      onClick={() =>
                        void navigator.clipboard
                          .writeText(`${window.location.origin}${link.url_path}`)
                          .then(() => notify("链接已复制"))
                          .catch(() => notify("复制失败，请手动选中", "error"))
                      }
                    >
                      复制
                    </button>
                    <button
                      className="icon-btn danger"
                      title="吊销"
                      onClick={() => void revokeShare(link.id)}
                    >
                      ✕
                    </button>
                  </li>
                ))}
                {shareLinks.length === 0 && <li className="muted tiny">还没有分享链接</li>}
              </ul>
            </div>

            <div className="share-block">
              <h4>导入 / 导出</h4>
              <p className="muted tiny">
                导出 Markdown 可以贴进文档，CSV 能直接用 Excel 打开；导入只新增，不会覆盖现有内容。
              </p>
              <div className="share-create">
                <button className="ghost-btn sm" onClick={() => void downloadExport("md")}>
                  导出 Markdown
                </button>
                <button className="ghost-btn sm" onClick={() => void downloadExport("csv")}>
                  导出 CSV
                </button>
                <button className="ghost-btn sm" onClick={() => void downloadExport("json")}>
                  导出 JSON
                </button>
                {canEdit && (
                  <label className="ghost-btn sm file-btn">
                    导入 Markdown
                    <input
                      type="file"
                      accept=".md,.markdown,.txt"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void importMarkdownFile(file);
                        event.target.value = "";
                      }}
                    />
                  </label>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={`toast ${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}
