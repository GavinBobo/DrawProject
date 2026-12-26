import type { GraphNode } from "../types";

export interface MoveTarget {
  parentId: string | null;
  index: number;
}

/** 与后端一致：兄弟列表包含里程碑，index 也按这个列表算 */
const siblingsOf = (nodes: GraphNode[], parentId: string | null) =>
  nodes
    .filter((n) => (n.parent_id ?? null) === parentId)
    .sort((a, b) => a.sort_key - b.sort_key);

/**
 * Tab：缩进到「上一个兄弟」底下（与 XMind / 大纲工具一致）。
 * 上一个兄弟不存在，或类型不允许（列不能挂在任务下）时返回 null。
 */
export function indentTarget(node: GraphNode, nodes: GraphNode[]): MoveTarget | null {
  if (node.node_type === "milestone") return null;
  const siblings = siblingsOf(nodes, node.parent_id ?? null);
  const position = siblings.findIndex((n) => n.id === node.id);
  if (position <= 0) return null;
  const previous = siblings[position - 1];
  if (node.node_type === "lane" && previous.node_type !== "lane") return null;
  if (previous.node_type === "milestone") return null;
  return { parentId: previous.id, index: 999 };
}

/**
 * Shift+Tab：提升一级，成为父节点的兄弟，并紧跟父节点之后。
 * 已经在顶层（或父节点是「项目立项/结束」）时返回 null。
 */
export function outdentTarget(node: GraphNode, nodes: GraphNode[]): MoveTarget | null {
  if (node.node_type === "milestone" || !node.parent_id) return null;
  const parent = nodes.find((n) => n.id === node.parent_id);
  if (!parent || parent.node_type === "milestone") return null;
  // 任务直接挂在列下 = 最外层任务，再提升就没有归属了
  if (node.node_type === "task" && parent.node_type === "lane") return null;
  const grandParentId = parent.parent_id ?? null;
  const siblings = siblingsOf(nodes, grandParentId);
  const parentIndex = siblings.findIndex((n) => n.id === parent.id);
  return { parentId: grandParentId, index: parentIndex < 0 ? 999 : parentIndex + 1 };
}
