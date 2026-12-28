import { useEffect, useState } from "react";
import { api } from "../api";
import CommentPanel from "./CommentPanel";
import type { Activity, Attachment, GraphEdge, GraphNode, Member } from "../types";

interface Props {
  node: GraphNode;
  nodes: GraphNode[];
  edges: GraphEdge[];
  members: Member[];
  activities: Activity[];
  canEdit: boolean;
  onPatch: (patch: Record<string, unknown>) => void;
  onDelete: () => void;
  onEdgeType: (edgeId: string, type: string) => void;
  onEdgeLabel: (edgeId: string, label: string) => void;
  onUnnest: () => void;
  onEdgeDelete: (edgeId: string) => void;
  onClose: () => void;
}

const STATUS_OPTIONS = [
  { value: "todo", label: "未开始" },
  { value: "doing", label: "进行中" },
  { value: "blocked", label: "受阻" },
  { value: "done", label: "已完成" },
];

const TYPE_LABEL: Record<string, string> = {
  lane: "列",
  task: "任务",
  milestone: "里程碑",
};

const EDGE_LABEL: Record<string, string> = {
  flow: "流程",
  ownership: "归属",
  reference: "参考",
};

export default function DetailDrawer({
  node,
  nodes,
  edges,
  members,
  activities,
  canEdit,
  onPatch,
  onDelete,
  onEdgeType,
  onEdgeLabel,
  onUnnest,
  onEdgeDelete,
  onClose,
}: Props) {
  const [title, setTitle] = useState(node.title);
  const [description, setDescription] = useState(node.description ?? "");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  useEffect(() => {
    setTitle(node.title);
    setDescription(node.description ?? "");
  }, [node.id, node.title, node.description]);

  useEffect(() => {
    let alive = true;
    setAttachmentError(null);
    api
      .listAttachments(node.id)
      .then((list) => {
        if (alive) setAttachments(list);
      })
      .catch(() => {
        if (alive) setAttachments([]);
      });
    return () => {
      alive = false;
    };
  }, [node.id]);

  const formatSize = (size: number) =>
    size >= 1024 * 1024
      ? `${(size / 1024 / 1024).toFixed(1)} MB`
      : size >= 1024
        ? `${Math.round(size / 1024)} KB`
        : `${size} B`;

  const upload = async (file: File | undefined) => {
    if (!file || !canEdit) return;
    setUploading(true);
    setAttachmentError(null);
    try {
      const created = await api.uploadAttachment(node.id, file);
      setAttachments((prev) => [...prev, created]);
    } catch (error) {
      setAttachmentError((error as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const removeAttachment = async (attachment: Attachment) => {
    if (!window.confirm(`删除附件「${attachment.filename}」？`)) return;
    try {
      await api.deleteAttachment(attachment.id);
      setAttachments((prev) => prev.filter((item) => item.id !== attachment.id));
    } catch (error) {
      setAttachmentError((error as Error).message);
    }
  };

  const titleOf = (id: string) => nodes.find((n) => n.id === id)?.title ?? "已删除";
  const parentNode = node.parent_id ? nodes.find((n) => n.id === node.parent_id) ?? null : null;
  const parentIsTask = parentNode?.node_type === "task";
  const related = edges.filter((e) => e.source_id === node.id || e.target_id === node.id);
  const children = nodes.filter((n) => n.parent_id === node.id);
  const isMilestone = node.node_type === "milestone";

  return (
    <aside className="drawer">
      <header className="drawer-head">
        <span className={`type-badge type-${node.node_type}`}>{TYPE_LABEL[node.node_type]}</span>
        <button className="icon-btn" onClick={onClose} title="关闭">
          ✕
        </button>
      </header>

      <input
        className="drawer-title"
        value={title}
        disabled={!canEdit}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => title.trim() && title !== node.title && onPatch({ title: title.trim() })}
      />

      <div className="drawer-section">
        <h4>位置</h4>
        <div className="path-line">
          {node.parent_id ? (
            <>
              <span className="muted">上级：</span>
              <span>{titleOf(node.parent_id)}</span>
              {parentIsTask && canEdit && (
                <button className="ghost-btn sm" onClick={onUnnest}>
                  提升一级
                </button>
              )}
            </>
          ) : (
            <span className="muted">顶级节点</span>
          )}
        </div>
      </div>

      <div className="drawer-section">
        <label className="field">
          <span>状态</span>
          <select
            value={node.status ?? "todo"}
            disabled={!canEdit || isMilestone}
            onChange={(e) => onPatch({ status: e.target.value })}
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>负责人</span>
          <select
            value={node.assignee_id ?? ""}
            disabled={!canEdit}
            onChange={(e) => onPatch({ assignee_id: e.target.value || null })}
          >
            <option value="">未指定</option>
            {members.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.display_name}
              </option>
            ))}
          </select>
        </label>

        <div className="field-row">
          <label className="field">
            <span>开始</span>
            <input
              type="date"
              value={node.start_date ?? ""}
              disabled={!canEdit}
              onChange={(e) => onPatch({ start_date: e.target.value || null })}
            />
          </label>
          <label className="field">
            <span>结束</span>
            <input
              type="date"
              value={node.end_date ?? ""}
              disabled={!canEdit}
              onChange={(e) => onPatch({ end_date: e.target.value || null })}
            />
          </label>
        </div>

        <label className="field">
          <span>颜色</span>
          <input
            type="color"
            value={node.color ?? "#4F86F7"}
            disabled={!canEdit}
            onChange={(e) => onPatch({ color: e.target.value })}
          />
        </label>

        <label className="field">
          <span>描述</span>
          <textarea
            rows={4}
            value={description}
            disabled={!canEdit}
            placeholder="支持 Markdown，可记录验收标准、前置条件…"
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() => description !== node.description && onPatch({ description })}
          />
        </label>
      </div>

      {node.node_type === "task" && (
        <div className="drawer-section">
          <h4>附件（{attachments.length}）</h4>
          <ul className="attachment-list">
            {attachments.map((attachment) => (
              <li key={attachment.id}>
                <button
                  className="attachment-name"
                  title="下载附件"
                  onClick={() => void api.downloadAttachment(attachment)}
                >
                  {attachment.filename}
                </button>
                <span className="muted tiny">{formatSize(attachment.size)}</span>
                {canEdit && (
                  <button
                    className="icon-btn danger"
                    title="删除附件"
                    onClick={() => void removeAttachment(attachment)}
                  >
                    ✕
                  </button>
                )}
              </li>
            ))}
            {attachments.length === 0 && <li className="muted">暂无附件</li>}
          </ul>
          {canEdit && (
            <label className={`upload-btn ${uploading ? "disabled" : ""}`}>
              {uploading ? "上传中…" : "＋ 上传附件（≤20MB）"}
              <input
                type="file"
                hidden
                disabled={uploading}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  void upload(file);
                }}
              />
            </label>
          )}
          {attachmentError && <p className="error-text">{attachmentError}</p>}
        </div>
      )}

      {children.length > 0 && (
        <div className="drawer-section">
          <h4>子节点（{children.length}）</h4>
          <ul className="mini-list">
            {children.map((child) => (
              <li key={child.id}>
                <span className="dot" data-type={child.node_type} />
                {child.title}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="drawer-section">
        <h4>关联连线（{related.length}）</h4>
        {related.length === 0 && <p className="muted">还没有连线，从节点右侧锚点拖出即可创建</p>}
        <ul className="edge-list">
          {related.map((edge) => {
            const outgoing = edge.source_id === node.id;
            return (
              <li key={edge.id}>
                <span className={`edge-tag ${edge.edge_type}`}>{EDGE_LABEL[edge.edge_type]}</span>
                <span className="edge-flow">
                  {outgoing ? `${node.title} → ${titleOf(edge.target_id)}` : `${titleOf(edge.source_id)} → ${node.title}`}
                </span>
                <select
                  className="mini-select"
                  value={edge.edge_type}
                  disabled={!canEdit}
                  onChange={(e) => onEdgeType(edge.id, e.target.value)}
                >
                  <option value="flow">流程</option>
                  <option value="ownership">归属</option>
                  <option value="reference">参考</option>
                </select>
                <input
                  className="edge-label-input"
                  placeholder="标签"
                  defaultValue={edge.label ?? ""}
                  disabled={!canEdit}
                  onBlur={(e) => {
                    if (e.target.value !== (edge.label ?? "")) onEdgeLabel(edge.id, e.target.value);
                  }}
                />
                <button className="icon-btn danger" disabled={!canEdit} onClick={() => onEdgeDelete(edge.id)}>
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="drawer-section">
        <h4>活动日志</h4>
        <ul className="activity-list">
          {activities.slice(0, 12).map((a) => (
            <li key={a.id}>
              <span className="activity-time">{a.created_at.slice(5, 16).replace("T", " ")}</span>
              <span>{a.summary}</span>
              <span className="activity-actor">{a.actor_name ?? "系统"}</span>
            </li>
          ))}
          {activities.length === 0 && <li className="muted">暂无记录</li>}
        </ul>
      </div>

      <div className="drawer-section">
        <CommentPanel
          entityType="node"
          entityId={node.id}
          members={members}
          canEdit={canEdit}
          compact
        />
      </div>

      {canEdit && !isMilestone && (
        <button className="danger-btn" onClick={onDelete}>
          删除{TYPE_LABEL[node.node_type]}
        </button>
      )}
    </aside>
  );
}
