import { describe, expect, it } from "vitest";
import type { GraphEdge, GraphNode } from "../types";
import { buildTaskHierarchy, keepLaneIds, summarizeLane } from "./timelineView";

const lanes = [
  { id: "a", parent_id: null },
  { id: "a1", parent_id: "a" },
  { id: "b", parent_id: null },
  { id: "b1", parent_id: "b" },
];

describe("keepLaneIds", () => {
  it("保留有任务的列及其祖先列", () => {
    const keep = keepLaneIds(lanes, ["a1"]);
    expect([...keep].sort()).toEqual(["a", "a1"]);
  });

  it("没有任务的兄弟列被隐藏", () => {
    const keep = keepLaneIds(lanes, ["b1"]);
    expect(keep.has("a")).toBe(false);
    expect(keep.has("a1")).toBe(false);
    expect(keep.has("b")).toBe(true);
  });

  it("未知列 ID 不会凭空出现在结果里", () => {
    const keep = keepLaneIds(lanes, ["missing"]);
    expect(keep.size).toBe(0);
  });
});

describe("summarizeLane", () => {
  const tasks = [
    { lane_id: "a", start: "2026-01-05", end: "2026-01-10", status: "done" },
    { lane_id: "a1", start: "2026-01-01", end: "2026-01-03", status: "doing" },
    { lane_id: "b", start: "2026-02-01", end: "2026-02-02", status: null },
  ];

  it("汇总父列时把子列任务一起算进来", () => {
    expect(summarizeLane(lanes, tasks, "a")).toEqual({
      start: "2026-01-01",
      end: "2026-01-10",
      done: 1,
      total: 2,
    });
  });

  it("不把兄弟列的任务算进来", () => {
    expect(summarizeLane(lanes, tasks, "b")).toEqual({
      start: "2026-02-01",
      end: "2026-02-02",
      done: 0,
      total: 1,
    });
  });

  it("没有任务时返回 null", () => {
    expect(summarizeLane(lanes, tasks, "b1")).toBeNull();
  });
});

function graphNode(partial: Partial<GraphNode> & { id: string; title: string; node_type: GraphNode["node_type"] }): GraphNode {
  return {
    project_id: "p",
    parent_id: null,
    description: "",
    depth: 1,
    sort_key: 1024,
    path: `/${partial.id}/`,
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
    ...partial,
  };
}

function edge(id: string, source: string, target: string): GraphEdge {
  return {
    id,
    project_id: "p",
    source_id: source,
    target_id: target,
    edge_type: "flow",
    flow_kind: "task",
    label: null,
    style: {},
  };
}

describe("buildTaskHierarchy", () => {
  const l1 = graphNode({ id: "l1", title: "需求", node_type: "lane", depth: 1 });
  const l2 = graphNode({ id: "l2", title: "需求拆解", node_type: "lane", depth: 2, parent_id: "l1" });
  const parentTask = graphNode({ id: "t1", title: "父任务", node_type: "task", parent_id: "l1", depth: 2 });
  const childTask = graphNode({ id: "t2", title: "子任务", node_type: "task", parent_id: "l2", depth: 3 });
  const sibling = graphNode({ id: "t3", title: "同层任务", node_type: "task", parent_id: "l1", depth: 2 });

  it("把与更高层任务连线的子层任务识别为子任务", () => {
    const result = buildTaskHierarchy([parentTask, childTask, sibling], [l1, l2], [edge("e1", "t1", "t2")]);
    expect(result.parentOf.get("t2")).toBe("t1");
    expect(result.derived.has("t2")).toBe(true);
  });

  it("同层任务之间的流程线不改变层级", () => {
    const result = buildTaskHierarchy([parentTask, childTask, sibling], [l1, l2], [edge("e1", "t1", "t3")]);
    expect(result.parentOf.has("t3")).toBe(false);
  });

  it("物理父子关系优先于连线推导", () => {
    const physical = graphNode({ id: "t4", title: "物理子任务", node_type: "task", parent_id: "t1", depth: 3 });
    const result = buildTaskHierarchy(
      [parentTask, childTask, physical],
      [l1, l2],
      [edge("e1", "t2", "t4")],
    );
    expect(result.parentOf.get("t4")).toBe("t1");
    expect(result.derived.has("t4")).toBe(false);
  });
});
