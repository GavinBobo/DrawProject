import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { memo, useState } from "react";
import type { GraphNode } from "../types";
import { formatShort } from "../utils/date";
import { LANE_W } from "../utils/layout";

export interface NodeData extends Record<string, unknown> {
  node: GraphNode;
  dimmed: boolean;
  highlight: boolean;
  /** 泳道竖线：相对节点顶部的偏移（子列会向上延伸到分组表头） */
  railTop?: number;
  /** 泳道竖线总高度，同一组列共用，保证底部齐平 */
  railHeight?: number;
  /** 分组最右侧补一条收口线 */
  railRight?: boolean;
  readOnly?: boolean;
  onAddLane?: (parentId: string | null) => void;
  onAddTask?: (laneId: string) => void;
  onRename?: (nodeId: string, title: string) => void;
  onDelete?: (nodeId: string) => void;
  onToggleCollapse?: (nodeId: string, collapsed: boolean) => void;
  taskCount?: number;
  onToggleStatus?: (nodeId: string, status: string) => void;
}

export type PFNode = Node<NodeData>;

const STATUS_LABEL: Record<string, string> = {
  todo: "未开始",
  doing: "进行中",
  blocked: "受阻",
  done: "已完成",
};

function MilestoneNodeBase({ data }: NodeProps<PFNode>) {
  const node = data.node;
  const isStart = node.meta.role === "start";
  return (
    <div className={`milestone ${isStart ? "milestone-start" : "milestone-end"} ${data.highlight ? "hl" : ""}`}>
      <Handle type="target" position={Position.Left} id="t" className="pfb-handle" />
      <span className="milestone-diamond">{isStart ? "◆" : "◇"}</span>
      <span className="milestone-title">{node.title}</span>
      <span className="milestone-date">{formatShort(node.start_date)}</span>
      <Handle type="source" position={Position.Right} id="s" className="pfb-handle" />
    </div>
  );
}

function LaneNodeBase({ data, id }: NodeProps<PFNode>) {
  const node = data.node;
  const collapsed = node.meta?.collapsed === true;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(node.title);

  const commit = () => {
    setEditing(false);
    if (draft.trim() && draft.trim() !== node.title) data.onRename?.(id, draft.trim());
  };

  return (
    <div
      className={`lane ${collapsed ? "collapsed" : ""} ${data.dimmed ? "dimmed" : ""} ${
        data.highlight ? "hl" : ""
      }`}
    >
      <span
        className="lane-rail"
        style={{ top: data.railTop ?? 0, height: data.railHeight ?? "100%" }}
        aria-hidden="true"
      />
      {data.railRight && (
        <span
          className="lane-rail right"
          style={{ top: data.railTop ?? 0, height: data.railHeight ?? "100%" }}
          aria-hidden="true"
        />
      )}
      <Handle
        type="target"
        position={Position.Left}
        id="t"
        className="pfb-handle lane-anchor"
        isConnectable={false}
      />
      <div
        className="lane-header"
        style={{ width: LANE_W, background: node.color ? `${node.color}22` : undefined }}
      >
        <div className="lane-title-wrap">
          <button
            className="collapse-btn"
            title={collapsed ? "展开该列" : "折叠该列"}
            onClick={(e) => {
              e.stopPropagation();
              data.onToggleCollapse?.(id, !collapsed);
            }}
          >
            {collapsed ? "▸" : "▾"}
          </button>
          <span className="lane-dot" style={{ background: node.color || "var(--accent)" }} />
          {editing ? (
            <input
              className="lane-title-input"
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === "Enter") commit();
                if (e.key === "Escape") {
                  setDraft(node.title);
                  setEditing(false);
                }
              }}
            />
          ) : (
            <span className="lane-title" onDoubleClick={() => setEditing(true)} title="双击重命名">
              {node.title}
            </span>
          )}
          <span className="lane-level">L{node.depth}</span>
          {collapsed && (
            <span className="lane-count">{data.taskCount ?? 0} 项</span>
          )}
        </div>
        {!data.readOnly && (
          <div className="lane-actions">
          <button
            className="icon-btn"
            title="在本列下新增子列（L+1）"
            onClick={(e) => {
              e.stopPropagation();
              data.onAddLane?.(id);
            }}
          >
            ＋子列
          </button>
          <button
            className="icon-btn"
            title="在右侧新增同级列"
            onClick={(e) => {
              e.stopPropagation();
              data.onAddLane?.(node.parent_id ?? null);
            }}
          >
            ＋同级
          </button>
          <button
            className="icon-btn danger"
            title="删除该列"
            onClick={(e) => {
              e.stopPropagation();
              data.onDelete?.(id);
            }}
          >
            ✕
          </button>
          </div>
        )}
      </div>
      {!collapsed && <div className="lane-body" />}
      {!collapsed && !data.readOnly && (
        <div className="lane-footer" style={{ width: LANE_W }}>
          <button
            className="ghost-btn"
            onClick={(e) => {
              e.stopPropagation();
              data.onAddTask?.(id);
            }}
          >
            ＋ 新建任务
          </button>
        </div>
      )}
      <Handle
        type="source"
        position={Position.Right}
        id="s"
        className="pfb-handle lane-anchor"
        isConnectable={false}
      />
    </div>
  );
}

function TaskNodeBase({ data, id }: NodeProps<PFNode>) {
  const node = data.node;
  const status = node.status ?? "todo";
  return (
    <div
      className={`task status-${status} ${data.dimmed ? "dimmed" : ""} ${data.highlight ? "hl" : ""}`}
      style={{ borderLeftColor: node.color || "var(--accent)" }}
    >
      <Handle type="target" position={Position.Left} id="t" className="pfb-handle" />
      <div className="task-title">{node.title}</div>
      <div className="task-meta">
        <button
          className={`status-chip status-chip-${status}`}
          disabled={data.readOnly}
          onClick={(e) => {
            e.stopPropagation();
            const order = ["todo", "doing", "blocked", "done"];
            const next = order[(order.indexOf(status) + 1) % order.length];
            data.onToggleStatus?.(id, next);
          }}
          title="点击切换状态"
        >
          {STATUS_LABEL[status] ?? status}
        </button>
        <span className="task-dates">
          {node.start_date ? `${formatShort(node.start_date)}~${formatShort(node.end_date ?? node.start_date)}` : "未排期"}
        </span>
      </div>
      <Handle type="source" position={Position.Right} id="s" className="pfb-handle" />
    </div>
  );
}

function sameRender(a: NodeProps<PFNode>, b: NodeProps<PFNode>) {
  const x = a.data;
  const y = b.data;
  return (
    x.node === y.node &&
    x.dimmed === y.dimmed &&
    x.highlight === y.highlight &&
    x.taskCount === y.taskCount
  );
}

export const MilestoneNode = memo(MilestoneNodeBase, sameRender);
export const LaneNode = memo(LaneNodeBase, sameRender);
export const TaskNode = memo(TaskNodeBase, sameRender);

export const nodeTypes = {
  milestone: MilestoneNode,
  lane: LaneNode,
  task: TaskNode,
};
