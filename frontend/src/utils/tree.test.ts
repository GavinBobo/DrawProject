import { describe, expect, it } from "vitest";
import type { GraphNode } from "../types";
import { indentTarget, outdentTarget } from "./tree";

function n(id: string, extra: Partial<GraphNode>): GraphNode {
  return {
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
  };
}

const start = n("start", { node_type: "milestone", depth: 0, sort_key: 0 });
const laneA = n("a", { sort_key: 1024 });
const laneB = n("b", { sort_key: 2048 });
const laneC = n("c", { sort_key: 3072 });
const taskA1 = n("a1", { node_type: "task", parent_id: "a", depth: 2, sort_key: 1024, path: "/a/a1/" });
const taskA2 = n("a2", { node_type: "task", parent_id: "a", depth: 2, sort_key: 2048, path: "/a/a2/" });

const nodes = [start, laneA, laneB, laneC, taskA1, taskA2];

describe("indentTarget (Tab)", () => {
  it("缩进到上一个兄弟下", () => {
    expect(indentTarget(laneB, nodes)).toEqual({ parentId: "a", index: 999 });
  });

  it("第一个兄弟无法缩进", () => {
    expect(indentTarget(laneA, nodes)).toBeNull();
  });

  it("任务缩进成上一个任务的子任务", () => {
    expect(indentTarget(taskA2, nodes)).toEqual({ parentId: "a1", index: 999 });
  });

  it("里程碑不能缩进", () => {
    expect(indentTarget(start, nodes)).toBeNull();
  });
});

describe("outdentTarget (Shift+Tab)", () => {
  it("子列提升到父列的层级并排在父列之后", () => {
    const sub = n("a-sub", { parent_id: "a", depth: 2, path: "/a/a-sub/" });
    expect(outdentTarget(sub, [...nodes, sub])).toEqual({ parentId: null, index: 2 });
  });

  it("任务提升回列", () => {
    const sub = n("a1-sub", {
      node_type: "task",
      parent_id: "a1",
      depth: 3,
      path: "/a/a1/a1-sub/",
    });
    // a 的子项是 [a1, a2]，提升后紧跟在父任务 a1 之后
    expect(outdentTarget(sub, [...nodes, sub])).toEqual({ parentId: "a", index: 1 });
  });

  it("列下的第一层任务不再提升（再往上就没有归属了）", () => {
    expect(outdentTarget(taskA1, nodes)).toBeNull();
  });

  it("顶层节点无法再提升", () => {
    expect(outdentTarget(laneA, nodes)).toBeNull();
    expect(outdentTarget(start, nodes)).toBeNull();
  });
});
