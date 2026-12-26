import type { GraphEdge, GraphNode } from "../types";

/** 只保留有可见任务的列，并把它们的祖先列一并保留，避免缩进断层 */
export function keepLaneIds(
  lanes: { id: string; parent_id: string | null }[],
  laneIdsWithItems: Iterable<string>,
): Set<string> {
  const byId = new Map(lanes.map((lane) => [lane.id, lane]));
  const keep = new Set<string>();
  for (const id of laneIdsWithItems) {
    let current = byId.get(id);
    while (current && !keep.has(current.id)) {
      keep.add(current.id);
      current = current.parent_id ? byId.get(current.parent_id) : undefined;
    }
  }
  return keep;
}

export interface LaneSummary {
  start: string;
  end: string;
  done: number;
  total: number;
}

export interface TaskHierarchy {
  /** 任务 -> 父任务（物理父子或连线推导） */
  parentOf: Map<string, string>;
  /** 由流程连线推导出来的子任务 */
  derived: Set<string>;
  /** 任务 -> 所属列 */
  laneOf: Map<string, string | null>;
}

/**
 * 任务层级：物理父子优先；若子层级任务与更高层任务有流程连线，
 * 则把更深一层的任务视为该任务的子任务（用于甘特展示）。
 */
export function buildTaskHierarchy(
  tasks: GraphNode[],
  lanes: GraphNode[],
  edges: GraphEdge[],
): TaskHierarchy {
  const nodeById = new Map<string, GraphNode>();
  for (const node of [...lanes, ...tasks]) nodeById.set(node.id, node);

  const laneOf = (task: GraphNode): GraphNode | null => {
    let current: GraphNode | undefined = task;
    const guard = new Set<string>();
    while (current && !guard.has(current.id)) {
      guard.add(current.id);
      if (current.node_type === "lane") return current;
      current = current.parent_id ? nodeById.get(current.parent_id) : undefined;
    }
    return null;
  };

  const parentOf = new Map<string, string>();
  for (const task of tasks) {
    const parent = task.parent_id ? nodeById.get(task.parent_id) : undefined;
    if (parent?.node_type === "task") parentOf.set(task.id, parent.id);
  }

  const laneDepth = new Map<string, number>();
  const laneOfId = new Map<string, string | null>();
  for (const task of tasks) {
    const lane = laneOf(task);
    laneDepth.set(task.id, lane?.depth ?? 1);
    laneOfId.set(task.id, lane?.id ?? null);
  }

  const derived = new Set<string>();
  for (const edge of edges) {
    if (edge.edge_type !== "flow") continue;
    const source = nodeById.get(edge.source_id);
    const target = nodeById.get(edge.target_id);
    if (source?.node_type !== "task" || target?.node_type !== "task") continue;
    const sourceDepth = laneDepth.get(source.id) ?? 1;
    const targetDepth = laneDepth.get(target.id) ?? 1;
    if (sourceDepth < targetDepth && !parentOf.has(target.id)) {
      parentOf.set(target.id, source.id);
      derived.add(target.id);
    } else if (targetDepth < sourceDepth && !parentOf.has(source.id)) {
      parentOf.set(source.id, target.id);
      derived.add(source.id);
    }
  }

  return { parentOf, derived, laneOf: laneOfId };
}

/** 汇总某列及其所有子列的任务跨度，用于 L1 / 层级视图的汇总条 */
export function summarizeLane(
  lanes: { id: string; parent_id: string | null }[],
  items: { lane_id: string | null; start: string; end: string; status: string | null }[],
  laneId: string,
): LaneSummary | null {
  const ids = new Set<string>([laneId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const lane of lanes) {
      if (lane.parent_id && ids.has(lane.parent_id) && !ids.has(lane.id)) {
        ids.add(lane.id);
        grew = true;
      }
    }
  }
  const own = items.filter((item) => item.lane_id && ids.has(item.lane_id));
  if (own.length === 0) return null;
  const start = own.reduce((min, item) => (item.start < min ? item.start : min), own[0].start);
  const end = own.reduce((max, item) => (item.end > max ? item.end : max), own[0].end);
  const done = own.filter((item) => item.status === "done").length;
  return { start, end, done, total: own.length };
}
