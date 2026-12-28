import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  ReactFlow,
  ReactFlowProvider,
  type Connection,
  type Edge,
  type EdgeProps,
  type OnNodeDrag,
  type ReactFlowInstance,
  getBezierPath,
  useUpdateNodeInternals,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GraphNode, GraphResponse, Member } from "../types";
import { laneAtPoint, taskAtPoint, type Box } from "../utils/layout";
import { nodeTypes, type PFNode } from "./nodes";

interface Props {
  graph: GraphResponse;
  allNodes: GraphNode[];
  boxes: Record<string, Box>;
  selectedId: string | null;
  selectedIds: string[];
  selectedEdgeIds: string[];
  dimmed: Set<string>;
  highlighted: Set<string>;
  canEdit: boolean;
  onSelect: (id: string | null) => void;
  onToggleSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onConnect: (sourceId: string, targetId: string) => void;
  onTaskDrop: (taskId: string, laneId: string, index: number) => void;
  onNestTask: (taskId: string, parentTaskId: string) => void;
  onPersistPosition: (nodeId: string, x: number, y: number) => void;
  onAddLane: (parentId: string | null) => void;
  onAddTask: (laneId: string) => void;
  onRename: (nodeId: string, title: string) => void;
  onDelete: (nodeId: string) => void;
  onToggleCollapse: (nodeId: string, collapsed: boolean) => void;
  onToggleStatus: (nodeId: string, status: string) => void;
  onSelectionChange: (nodes: string[], edges: string[]) => void;
  onEdgeFocus: (edgeId: string | null) => void;
  focusRequest: { id: string; token: number } | null;
  members: Member[];
  selectedCount: number;
  onBulkStatus: (status: string) => void;
  onBulkAssignee: (assigneeId: string) => void;
  onBulkClearDates: () => void;
  onBulkDelete: () => void;
  onBulkSavePath: () => void;
  onClearSelection: () => void;
  onNodesDeleted: (ids: string[]) => void;
  onEdgesDeleted: (ids: string[]) => void;
  onEdgeDelete: (id: string) => void;
}

/** 连线悬停时在中点显示删除按钮，避免必须精确点中细线 */
function DeletableEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  label,
  selected,
  data,
}: EdgeProps) {
  const [hovered, setHovered] = useState(false);
  const hideTimer = useRef<number | null>(null);
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  const onDelete = (data as { onDelete?: (edgeId: string) => void } | undefined)?.onDelete;
  const onSelect = (data as { onSelect?: (edgeId: string) => void } | undefined)?.onSelect;
  const selectedFromState = (data as { selectedEdge?: boolean } | undefined)?.selectedEdge === true;
  const show = () => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    setHovered(true);
  };
  const scheduleHide = () => {
    hideTimer.current = window.setTimeout(() => setHovered(false), 160);
  };
  return (
    <g
      onMouseEnter={show}
      onMouseLeave={scheduleHide}
      onPointerDown={(event) => {
        event.stopPropagation();
        onSelect?.(id);
      }}
      onClick={(event) => {
        event.stopPropagation();
        onSelect?.(id);
      }}
    >
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} interactionWidth={30} />
      <EdgeLabelRenderer>
        {label && (
          <div
            className="edge-chip"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {label}
          </div>
        )}
        {onDelete && (hovered || selected || selectedFromState) && (
          <button
            className="edge-delete-btn nodrag nopan"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY - 20}px)` }}
            onClick={(event) => {
              event.stopPropagation();
              onDelete(id);
            }}
            onMouseEnter={show}
            onMouseLeave={scheduleHide}
            title="删除这条连线"
          >
            ✕
          </button>
        )}
      </EdgeLabelRenderer>
    </g>
  );
}

const edgeTypes = { deletable: DeletableEdge };

function GraphCanvasInner({
  graph,
  allNodes,
  boxes,
  selectedId,
  selectedIds,
  selectedEdgeIds,
  dimmed,
  highlighted,
  canEdit,
  onSelect,
  onToggleSelect,
  onOpen,
  onConnect,
  onTaskDrop,
  onNestTask,
  onPersistPosition,
  onAddLane,
  onAddTask,
  onRename,
  onDelete,
  onToggleCollapse,
  onToggleStatus,
  onSelectionChange,
  onEdgeFocus,
  focusRequest,
  members,
  selectedCount,
  onBulkStatus,
  onBulkAssignee,
  onBulkClearDates,
  onBulkDelete,
  onBulkSavePath,
  onClearSelection,
  onNodesDeleted,
  onEdgesDeleted,
  onEdgeDelete,
}: Props) {
  const [dragShift, setDragShift] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const flowRef = useRef<ReactFlowInstance<PFNode, Edge> | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const lastClick = useRef<{ id: string; at: number }>({ id: "", at: 0 });
  const updateNodeInternals = useUpdateNodeInternals();

  const childCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const node of allNodes) {
      if (node.parent_id) map.set(node.parent_id, (map.get(node.parent_id) ?? 0) + 1);
    }
    return map;
  }, [allNodes]);

  useEffect(() => {
    if (!focusRequest) return;
    const box = boxes[focusRequest.id];
    const instance = flowRef.current;
    if (!box || !instance) return;
    instance.setCenter(box.x + box.w / 2, box.y + box.h / 2, {
      zoom: Math.max(instance.getZoom(), 0.8),
      duration: 420,
    });
  }, [focusRequest, boxes]);

  /** 容器高度变化（如自适应甘特）后让 React Flow 重新测量节点，避免节点被判定为未测量而隐藏 */
  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() =>
        updateNodeInternals(graph.nodes.map((node) => node.id)),
      );
    });
    observer.observe(element);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [updateNodeInternals, graph.nodes]);

  /** 同一组泳道共用一条顶部基准线和底部收口线，列线因此能通高对齐 */
  const laneRails = useMemo(() => {
    const roots = graph.nodes.filter((n) => n.node_type === "lane" && !n.parent_id);
    const rootBoxes = roots.map((n) => boxes[n.id]).filter((b): b is NonNullable<typeof b> => !!b);
    if (!rootBoxes.length) return null;
    const top = Math.min(...rootBoxes.map((b) => b.y));
    const bottom = Math.max(...rootBoxes.map((b) => b.y + b.h));
    let rightMostId: string | null = null;
    let rightMostX = Number.NEGATIVE_INFINITY;
    roots.forEach((n) => {
      const box = boxes[n.id];
      if (box && box.x + box.w > rightMostX) {
        rightMostX = box.x + box.w;
        rightMostId = n.id;
      }
    });
    return { top, bottom, rightMostId };
  }, [graph.nodes, boxes]);

  const rfNodes: PFNode[] = useMemo(
    () =>
      graph.nodes.map((node) => {
        const box = boxes[node.id] ?? { x: 0, y: 0, w: 200, h: 80 };
        const shifted =
          dragShift &&
          (node.id === dragShift.id || node.path.includes(dragShift.id)) &&
          node.id !== dragShift.id;
        return {
          id: node.id,
          type: node.node_type,
          selected: selectedIds.includes(node.id),
          position: {
            x: shifted ? box.x + dragShift!.dx : box.x,
            y: shifted ? box.y + dragShift!.dy : box.y,
          },
          data: {
            node,
            dimmed: dimmed.has(node.id),
            highlight: highlighted.has(node.id) || selectedId === node.id,
            ...(node.node_type === "lane" && laneRails
              ? {
                  railTop: laneRails.top - box.y,
                  railHeight: laneRails.bottom - laneRails.top,
                  railRight: laneRails.rightMostId === node.id,
                }
              : {}),
            readOnly: !canEdit,
            onAddLane,
            onAddTask,
            onRename,
            onDelete,
            onToggleCollapse,
            taskCount: childCounts.get(node.id) ?? 0,
            onToggleStatus,
          },
          style: {
            width: box.w,
            height: box.h,
            // 甬道容器不拦截鼠标，连线可悬停删除；列头/底部按钮由 CSS 恢复可点
            ...(node.node_type === "lane" ? { pointerEvents: "none" as const } : {}),
          },
          draggable: canEdit && node.node_type !== "lane",
          selectable: true,
          zIndex: node.node_type === "lane" ? 0 : node.node_type === "task" ? 1 : 2,
        } satisfies PFNode;
      }),
    [graph.nodes, childCounts, boxes, dimmed, highlighted, selectedId, selectedIds, canEdit, dragShift, onAddLane, onAddTask, onRename, onDelete, onToggleCollapse, onToggleStatus, laneRails],
  );

  const rfEdges: Edge[] = useMemo(
    () =>
      graph.edges.map((edge) => {
        const base: Edge = {
          id: edge.id,
          source: edge.source_id,
          target: edge.target_id,
          sourceHandle: "s",
          targetHandle: "t",
          type: "deletable",
          data: {
            ...(canEdit ? { onDelete: onEdgeDelete, selectedEdge: selectedEdgeIds.includes(edge.id) } : {}),
            onSelect: onEdgeFocus,
          },
          label:
            edge.label && (edge.edge_type !== "flow" || selectedEdgeIds.includes(edge.id))
              ? edge.label
              : undefined,
          animated: false,
          style: {},
        };
        if (edge.edge_type === "flow") {
          base.style = { stroke: "var(--edge-flow)", strokeWidth: 2, opacity: 0.9 };
          base.markerEnd = {
            type: "arrowclosed",
            color: "var(--edge-flow)",
            width: 16,
            height: 16,
          };
        } else if (edge.edge_type === "ownership") {
          base.style = {
            stroke: "var(--edge-ownership)",
            strokeWidth: 1.4,
            strokeDasharray: "1 0",
            opacity: 0.75,
          };
        } else {
          base.style = {
            stroke: "var(--edge-reference)",
            strokeWidth: 1.2,
            strokeDasharray: "5 5",
            opacity: 0.7,
          };
          base.markerEnd = {
            type: "arrowclosed",
            color: "var(--edge-reference)",
            width: 12,
            height: 12,
          };
        }
        if (highlighted.has(edge.source_id) && highlighted.has(edge.target_id)) {
          base.style = { ...base.style, strokeWidth: 3.2, opacity: 1 };
        }
        if (selectedEdgeIds.includes(edge.id)) {
          base.style = { ...base.style, strokeWidth: 3.6, opacity: 1 };
        }
        return base;
      }),
    [graph.edges, highlighted, selectedEdgeIds, onEdgeDelete, onEdgeFocus],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      const source = graph.nodes.find((n) => n.id === connection.source);
      const target = graph.nodes.find((n) => n.id === connection.target);
      if (source?.node_type === "lane" || target?.node_type === "lane") return;
      onConnect(connection.source, connection.target);
    },
    [graph.nodes, onConnect],
  );

  const handleDragStop: OnNodeDrag<PFNode> = useCallback(
    (_event, node) => {
      const original = graph.nodes.find((n) => n.id === node.id);
      if (!original) return;
      setDragShift(null);

      if (original.node_type === "task") {
        const box = boxes[original.id];
        const center = {
          x: node.position.x + (box?.w ?? 260) / 2,
          y: node.position.y + (box?.h ?? 64) / 2,
        };
        const blocked = new Set(
          graph.nodes
            .filter((n) => n.id === original.id || n.path.startsWith(original.path))
            .map((n) => n.id),
        );
        const parentTask = taskAtPoint(graph.nodes, boxes, center, blocked);
        if (parentTask) {
          onNestTask(original.id, parentTask.id);
          return;
        }
        const lane = laneAtPoint(graph.nodes, boxes, center);
        if (lane) {
          const siblings = graph.nodes
            .filter(
              (n) =>
                n.parent_id === lane.id && n.node_type === "task" && n.id !== original.id,
            )
            .sort((a, b) => a.sort_key - b.sort_key);
          let index = siblings.length;
          for (let i = 0; i < siblings.length; i += 1) {
            const siblingBox = boxes[siblings[i].id];
            if (siblingBox && node.position.y < siblingBox.y + siblingBox.h / 2) {
              index = i;
              break;
            }
          }
          if (lane.id !== original.parent_id || index !== original.sort_key / 1024 - 1) {
            onTaskDrop(original.id, lane.id, index);
            return;
          }
        }
      }

      onPersistPosition(original.id, node.position.x, node.position.y);
    },
    [graph.nodes, boxes, onTaskDrop, onNestTask, onPersistPosition],
  );

  return (
    <div className="canvas" ref={canvasRef}>
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onInit={(instance) => {
          flowRef.current = instance;
        }}
        onConnect={handleConnect}
        onNodeClick={(event, node) => {
          const now = Date.now();
          const isDouble = lastClick.current.id === node.id && now - lastClick.current.at < 450;
          lastClick.current = { id: node.id, at: now };
          if (isDouble) {
            onOpen(node.id);
            return;
          }
          if (event.shiftKey || event.ctrlKey || event.metaKey) {
            onToggleSelect(node.id);
            return;
          }
          onSelect(node.id);
          if (node.data.node.node_type === "task") onOpen(node.id);
        }}
        onNodeDoubleClick={(_e, node) => onOpen(node.id)}
        onPaneClick={() => {
          onSelect(null);
          onEdgeFocus(null);
        }}
        onNodeDrag={(_e, node) => {
          const original = graph.nodes.find((n) => n.id === node.id);
          if (!original || original.node_type === "task") return;
          const box = boxes[original.id];
          if (!box) return;
          setDragShift({
            id: original.id,
            dx: node.position.x - box.x,
            dy: node.position.y - box.y,
          });
        }}
        onNodeDragStop={handleDragStop}
        onNodesDelete={(nodes) => onNodesDeleted(nodes.map((n) => n.id))}
        onEdgesDelete={(edges) => onEdgesDeleted(edges.map((e) => e.id))}
        onEdgeClick={(_e, edge) => onEdgeFocus(edge.id)}
        onSelectionChange={({ nodes, edges }) =>
          onSelectionChange(
            nodes.map((n) => n.id),
            edges.map((e) => e.id),
          )
        }
        nodesDraggable={canEdit}
        nodesConnectable={canEdit}
        elementsSelectable
        selectionOnDrag
        panOnDrag={[1, 2]}
        selectionKeyCode="Shift"
        multiSelectionKeyCode={["Meta", "Control"]}
        defaultViewport={{ x: 24, y: 24, zoom: 0.78 }}
        minZoom={0.15}
        maxZoom={2}
        zoomOnDoubleClick={false}
        proOptions={{ hideAttribution: true }}
        defaultEdgeOptions={{ type: "smoothstep" }}
      >
        <Background gap={22} size={1} color="var(--grid-dot)" />
        <Controls showInteractive={false} />
      </ReactFlow>
      <div className="canvas-legend">
        <span><i className="legend-line flow" />流程</span>
        <span><i className="legend-line ownership" />归属</span>
        <span><i className="legend-line reference" />参考</span>
        <span className="legend-hint">Shift+拖拽框选 · 中键平移</span>
      </div>

      {selectedCount > 1 && (
        <div className="bulk-bar">
          <span className="bulk-count">已选 {selectedCount} 项</span>
          <span className="bulk-sep" />
          <span className="bulk-label">状态</span>
          {(
            [
              ["todo", "未开始"],
              ["doing", "进行中"],
              ["blocked", "受阻"],
              ["done", "已完成"],
            ] as const
          ).map(([status, label]) => (
            <button key={status} className="ghost-btn sm" onClick={() => onBulkStatus(status)}>
              {label}
            </button>
          ))}
          <span className="bulk-sep" />
          <select
            className="mini-select"
            value=""
            onChange={(event) => event.target.value && onBulkAssignee(event.target.value)}
            title="批量设置负责人"
          >
            <option value="">设置负责人…</option>
            {members.map((member) => (
              <option key={member.user_id} value={member.user_id}>
                {member.display_name}
              </option>
            ))}
          </select>
          <button className="ghost-btn sm" onClick={onBulkClearDates}>
            置为未排期
          </button>
          <button className="ghost-btn sm" onClick={onBulkSavePath}>
            存为主线
          </button>
          <button className="ghost-btn sm danger" onClick={onBulkDelete}>
            删除
          </button>
          <button className="icon-btn" onClick={onClearSelection} title="取消选择">
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

export type { GraphNode };

export default function GraphCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <GraphCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
