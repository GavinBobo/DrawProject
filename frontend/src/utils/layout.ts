import type { GraphNode } from "../types";

export const LANE_W = 380;
export const LANE_HEADER = 56;
export const LANE_FOOTER = 44;
export const LANE_PAD = 52;
export const TASK_H = 64;
export const TASK_GAP = 34;
export const MILESTONE_W = 150;
/** 里程碑与任务同高，顶部对齐后视觉更整齐 */
export const MILESTONE_H = TASK_H;
export const ROOT_GAP = 84;
export const CHILD_GAP = 0;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutResult {
  boxes: Record<string, Box>;
  width: number;
  height: number;
}

export function computeLayout(nodes: GraphNode[]): LayoutResult {
  const byParent = new Map<string | null, GraphNode[]>();
  for (const node of nodes) {
    const key = node.parent_id ?? null;
    const list = byParent.get(key) ?? [];
    list.push(node);
    byParent.set(key, list);
  }
  for (const list of byParent.values()) list.sort((a, b) => a.sort_key - b.sort_key);

  const tasksOf = (laneId: string) =>
    (byParent.get(laneId) ?? []).filter((n) => n.node_type === "task");
  const childLanesOf = (laneId: string) =>
    (byParent.get(laneId) ?? []).filter((n) => n.node_type === "lane");

  /** 任务可以再挂子任务：按 DFS 展平，深度决定缩进 */
  const flattenTasks = (laneId: string): { task: GraphNode; indent: number }[] => {
    const rows: { task: GraphNode; indent: number }[] = [];
    const walk = (parentId: string, indent: number) => {
      for (const task of tasksOf(parentId)) {
        rows.push({ task, indent });
        walk(task.id, indent + 1);
      }
    };
    walk(laneId, 0);
    return rows;
  };

  const sizes = new Map<string, { w: number; h: number }>();
  const isCollapsed = (node: GraphNode) => node.meta?.collapsed === true;

  function sizeLane(lane: GraphNode): { w: number; h: number } {
    if (sizes.has(lane.id)) return sizes.get(lane.id)!;
    if (isCollapsed(lane)) {
      const collapsedSize = { w: LANE_W, h: LANE_HEADER + 34 };
      sizes.set(lane.id, collapsedSize);
      return collapsedSize;
    }
    const tasks = flattenTasks(lane.id);
    const children = childLanesOf(lane.id);
    const rows = Math.max(tasks.length, 1);
    const ownBodyH = LANE_PAD * 2 + rows * TASK_H + Math.max(rows - 1, 0) * TASK_GAP;
    let childW = 0;
    let childBodyH = 0;
    for (const child of children) {
      const s = sizeLane(child);
      childW += s.w + CHILD_GAP;
      // 子列与父列共用同一行表头，占的是父列表头以下的体区
      childBodyH = Math.max(childBodyH, s.h - LANE_HEADER);
    }
    const bodyH = Math.max(ownBodyH, childBodyH);
    const size = {
      w: LANE_W + childW,
      h: LANE_HEADER + bodyH + LANE_FOOTER,
    };
    sizes.set(lane.id, size);
    return size;
  }

  const boxes: Record<string, Box> = {};

  function placeChildren(lane: GraphNode, originX: number, originY: number) {
    if (isCollapsed(lane)) return;
    const rows = flattenTasks(lane.id);
    rows.forEach(({ task, indent }, index) => {
      const indentPx = Math.min(indent, 4) * 18;
      boxes[task.id] = {
        x: originX + LANE_PAD + indentPx,
        y: originY + LANE_HEADER + LANE_PAD + index * (TASK_H + TASK_GAP),
        w: LANE_W - LANE_PAD * 2 - indentPx,
        h: TASK_H,
      };
    });
    let cx = originX + LANE_W + CHILD_GAP;
    for (const child of childLanesOf(lane.id)) {
      const s = sizeLane(child);
      // 表头对齐：子列与父列从同一 y 开始，表头落在同一行
      boxes[child.id] = { x: cx, y: originY, w: s.w, h: s.h };
      placeChildren(child, cx, originY);
      cx += s.w + CHILD_GAP;
    }
  }

  const roots = (byParent.get(null) ?? []).filter(
    (n) => n.node_type === "milestone" || n.node_type === "lane",
  );
  /** 里程碑与第一行任务顶部对齐：列头高度 + 任务上留白 */
  const milestoneTop = LANE_HEADER + LANE_PAD;

  let x = 0;
  let prevRootType: GraphNode["node_type"] | null = null;
  for (const root of roots) {
    const gap = prevRootType === "lane" && root.node_type === "lane" ? 0 : ROOT_GAP;
    if (prevRootType !== null) x += gap;
    if (root.node_type === "milestone") {
      boxes[root.id] = { x, y: milestoneTop, w: MILESTONE_W, h: MILESTONE_H };
      x += MILESTONE_W;
      prevRootType = root.node_type;
      continue;
    }
    const size = sizeLane(root);
    boxes[root.id] = { x, y: 0, w: size.w, h: size.h };
    placeChildren(root, x, 0);
    x += size.w;
    prevRootType = root.node_type;
  }

  // manual positions override, shifting descendants together
  const childrenIndex = new Map<string, GraphNode[]>();
  for (const node of nodes) {
    if (node.parent_id) {
      const list = childrenIndex.get(node.parent_id) ?? [];
      list.push(node);
      childrenIndex.set(node.parent_id, list);
    }
  }

  function shiftSubtree(nodeId: string, dx: number, dy: number) {
    const box = boxes[nodeId];
    if (!box) return;
    box.x += dx;
    box.y += dy;
    for (const child of childrenIndex.get(nodeId) ?? []) shiftSubtree(child.id, dx, dy);
  }

  for (const node of nodes) {
    // 泳道列永远按结构自动排布：表头同一行、列间无缝
    if (node.node_type === "lane") continue;
    if (node.pos_x == null || node.pos_y == null) continue;
    const box = boxes[node.id];
    if (!box) continue;
    const dx = node.pos_x - box.x;
    const dy = node.pos_y - box.y;
    if (dx !== 0 || dy !== 0) shiftSubtree(node.id, dx, dy);
  }

  const values = Object.values(boxes);
  const width = values.reduce((max, box) => Math.max(max, box.x + box.w), 0);
  const height = values.reduce((max, box) => Math.max(max, box.y + box.h), 0);
  return { boxes, width: width + 120, height: height + 120 };
}

/** Find which lane a point belongs to, deepest first. */
export function laneAtPoint(
  nodes: GraphNode[],
  boxes: Record<string, Box>,
  point: { x: number; y: number },
): GraphNode | null {
  let best: GraphNode | null = null;
  let bestArea = Infinity;
  for (const node of nodes) {
    if (node.node_type !== "lane") continue;
    const box = boxes[node.id];
    if (!box) continue;
    if (
      point.x >= box.x &&
      point.x <= box.x + box.w &&
      point.y >= box.y &&
      point.y <= box.y + box.h
    ) {
      const area = box.w * box.h;
      if (area < bestArea) {
        bestArea = area;
        best = node;
      }
    }
  }
  return best;
}

/** 找到点所在的最近一个任务卡片（用于「拖到任务上变成子任务」） */
export function taskAtPoint(
  nodes: GraphNode[],
  boxes: Record<string, Box>,
  point: { x: number; y: number },
  exclude: Set<string>,
): GraphNode | null {
  let best: GraphNode | null = null;
  let bestArea = Infinity;
  for (const node of nodes) {
    if (node.node_type !== "task" || exclude.has(node.id)) continue;
    const box = boxes[node.id];
    if (!box) continue;
    if (
      point.x >= box.x &&
      point.x <= box.x + box.w &&
      point.y >= box.y &&
      point.y <= box.y + box.h
    ) {
      const area = box.w * box.h;
      if (area < bestArea) {
        bestArea = area;
        best = node;
      }
    }
  }
  return best;
}
