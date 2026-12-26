import { describe, expect, it } from "vitest";
import type { GraphNode } from "../types";
import { computeLayout } from "./layout";

/**
 * 列树布局必须在 1000 节点规模下保持线性可控。
 * 曾经每次渲染对每个节点做一次全量 filter（O(n²)），1k 节点时约 96 万次比较。
 */
function buildBigGraph(laneCount: number, tasksPerLane: number): GraphNode[] {
  const nodes: GraphNode[] = [];
  const base = (id: string, extra: Partial<GraphNode>): GraphNode => ({
    id,
    project_id: "p",
    parent_id: null,
    node_type: "lane",
    title: id,
    description: "",
    depth: 1,
    sort_key: 1024,
    path: `/${id}/`,
    start_date: null,
    end_date: null,
    status: null,
    priority: null,
    assignee_id: null,
    color: null,
    progress: null,
    pos_x: null,
    pos_y: null,
    meta: {},
    version: 1,
    ...extra,
  });

  nodes.push(base("start", { node_type: "milestone", depth: 0, sort_key: 0 }));
  for (let lane = 0; lane < laneCount; lane += 1) {
    const laneId = `lane-${lane}`;
    nodes.push(base(laneId, { sort_key: (lane + 1) * 1024, title: `阶段${lane}` }));
    for (let task = 0; task < tasksPerLane; task += 1) {
      const taskId = `${laneId}-task-${task}`;
      nodes.push(
        base(taskId, {
          node_type: "task",
          parent_id: laneId,
          depth: 2,
          sort_key: (task + 1) * 1024,
          path: `/${laneId}/${taskId}/`,
          title: `任务${task}`,
        }),
      );
    }
  }
  nodes.push(base("end", { node_type: "milestone", depth: 0, sort_key: 9_000_000 }));
  return nodes;
}

describe("layout performance", () => {
  it("lays out 1000 nodes quickly", () => {
    const nodes = buildBigGraph(20, 49); // 2 + 20 + 980 = 1002
    expect(nodes.length).toBeGreaterThanOrEqual(1000);

    const started = performance.now();
    const result = computeLayout(nodes);
    const elapsed = performance.now() - started;

    expect(Object.keys(result.boxes).length).toBe(nodes.length);
    expect(elapsed).toBeLessThan(300);

    // 位置必须单调：后面的列在右边
    const firstLane = result.boxes["lane-0"];
    const lastLane = result.boxes["lane-19"];
    expect(lastLane.x).toBeGreaterThan(firstLane.x);
  });

  it("stays linear when the graph doubles", () => {
    const small = buildBigGraph(10, 49);
    const large = buildBigGraph(20, 49);

    const time = (nodes: GraphNode[]) => {
      const started = performance.now();
      computeLayout(nodes);
      return performance.now() - started;
    };

    time(small); // warm up
    const smallMs = time(small);
    const largeMs = time(large);
    // 双倍节点不应出现平方级增长（给足抖动余量）
    expect(largeMs).toBeLessThan(Math.max(smallMs * 4, 120));
  });
});
