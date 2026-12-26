import { describe, expect, it } from "vitest";
import type { GraphNode } from "../types";
import { computeLayout, LANE_HEADER, LANE_PAD, LANE_W, TASK_GAP, TASK_H, taskAtPoint } from "./layout";

function node(partial: Partial<GraphNode> & { id: string; title: string }): GraphNode {
  return {
    project_id: "p",
    parent_id: null,
    node_type: "lane",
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

const start = node({ id: "start", title: "立项", node_type: "milestone", sort_key: 0, path: "/start/" });
const end = node({ id: "end", title: "结束", node_type: "milestone", sort_key: 9000, path: "/end/" });
const laneA = node({ id: "a", title: "需求", sort_key: 1024 });
const laneB = node({ id: "b", title: "设计", sort_key: 2048 });
const subB = node({ id: "b1", title: "设计评审", parent_id: "b", depth: 2, path: "/b/b1/" });
const taskA = node({ id: "t1", title: "任务", node_type: "task", parent_id: "a", depth: 2, path: "/a/t1/" });

describe("computeLayout", () => {
  it("places milestones left of the first lane and right of the last", () => {
    const { boxes } = computeLayout([start, laneA, laneB, end]);
    expect(boxes.start.x).toBe(0);
    expect(boxes.start.y).toBe(LANE_HEADER + LANE_PAD);
    expect(boxes.start.h).toBe(TASK_H);
    expect(boxes.a.x).toBeGreaterThan(boxes.start.x);
    expect(boxes.end.x).toBeGreaterThan(boxes.b.x);
  });

  it("nests a sub-lane to the right of its parent", () => {
    const { boxes } = computeLayout([start, laneA, laneB, subB, end]);
    expect(boxes.b.w).toBeGreaterThan(LANE_W);
    expect(boxes.b1.x).toBe(boxes.b.x + LANE_W);
    expect(boxes.b1.y).toBe(boxes.b.y);
  });

  it("keeps sibling lanes flush so one vertical line separates them", () => {
    const { boxes } = computeLayout([start, laneA, laneB, end]);
    expect(boxes.b.x).toBe(boxes.a.x + boxes.a.w);
  });

  it("aligns lane headers on one row and keeps task spacing uniform", () => {
    const twice = node({ id: "t2", title: "任务2", node_type: "task", parent_id: "a", depth: 2, path: "/a/t2/", sort_key: 2048 });
    const { boxes } = computeLayout([start, laneA, taskA, twice, end]);
    expect(boxes.t1.y).toBe(boxes.a.y + LANE_HEADER + LANE_PAD);
    expect(boxes.t2.y - boxes.t1.y).toBe(TASK_H + TASK_GAP);
  });

  it("stacks tasks inside their lane", () => {
    const twice = node({ id: "t2", title: "任务2", node_type: "task", parent_id: "a", depth: 2, path: "/a/t2/", sort_key: 2048 });
    const { boxes } = computeLayout([start, laneA, taskA, twice, end]);
    expect(boxes.t1.x).toBe(boxes.t2.x);
    expect(boxes.t2.y).toBeGreaterThan(boxes.t1.y);
  });

  it("ignores manual positions on lanes and keeps headers on one row", () => {
    const moved = { ...laneA, pos_x: 900, pos_y: 40 };
    const { boxes } = computeLayout([start, moved, taskA, end]);
    expect(boxes.a.y).toBe(0);
    expect(boxes.a.x).not.toBe(900);
  });

  it("still honors manual positions on tasks", () => {
    const moved = { ...taskA, pos_x: 260, pos_y: 120 };
    const { boxes } = computeLayout([start, laneA, moved, end]);
    expect(boxes.t1.x).toBe(260);
    expect(boxes.t1.y).toBe(120);
  });

  it("collapses a lane to a header-only box and hides its children", () => {
    const collapsed = { ...laneB, meta: { collapsed: true } };
    const { boxes } = computeLayout([start, laneA, collapsed, subB, end]);
    expect(boxes.b.h).toBeLessThan(100);
    expect(boxes.b1).toBeUndefined();
  });

  it("indents a sub-task under its parent task and grows the lane", () => {
    const child = node({
      id: "t1a",
      title: "子任务",
      node_type: "task",
      parent_id: "t1",
      depth: 3,
      path: "/a/t1/t1a/",
      sort_key: 1024,
    });
    const flat = computeLayout([start, laneA, taskA, end]);
    const nested = computeLayout([start, laneA, taskA, child, end]);
    expect(nested.boxes.t1a.x).toBeGreaterThan(nested.boxes.t1.x);
    expect(nested.boxes.t1a.w).toBeLessThan(nested.boxes.t1.w);
    expect(nested.boxes.a.h).toBeGreaterThan(flat.boxes.a.h);
    expect(nested.boxes.t1a.y).toBeGreaterThan(nested.boxes.t1.y);
  });
});

describe("taskAtPoint (拖到任务上变子任务)", () => {
  const { boxes } = computeLayout([start, laneA, taskA, end]);
  const box = boxes.t1;
  const inside = { x: box.x + box.w / 2, y: box.y + box.h / 2 };

  it("hits the task under the pointer", () => {
    expect(taskAtPoint([taskA], boxes, inside, new Set())?.id).toBe("t1");
  });

  it("misses empty space", () => {
    expect(taskAtPoint([taskA], boxes, { x: box.x - 40, y: box.y - 40 }, new Set())).toBeNull();
  });

  it("ignores excluded nodes (自己与子孙)", () => {
    expect(taskAtPoint([taskA], boxes, inside, new Set(["t1"]))).toBeNull();
  });

  it("ignores lanes and milestones", () => {
    expect(taskAtPoint([laneA, start], boxes, { x: boxes.a.x + 10, y: boxes.a.y + 10 }, new Set())).toBeNull();
  });
});
