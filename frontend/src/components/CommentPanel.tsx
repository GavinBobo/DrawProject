import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { Comment, Member } from "../types";

interface Props {
  entityType: "node" | "page";
  entityId: string;
  members: Member[];
  canEdit: boolean;
  /** 紧凑模式：放在抽屉里，去掉外边框 */
  compact?: boolean;
}

let cachedUserId: string | null = null;

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 从正文里把「@某人」解析成 id：命中成员名即算提及 */
function extractMentions(body: string, members: Member[]) {
  const hits: string[] = [];
  const sorted = [...members].sort((a, b) => b.display_name.length - a.display_name.length);
  for (const member of sorted) {
    if (body.includes(`@${member.display_name}`) && !hits.includes(member.user_id)) {
      hits.push(member.user_id);
    }
  }
  return hits;
}

export default function CommentPanel({ entityType, entityId, members, canEdit, compact }: Props) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [myId, setMyId] = useState<string | null>(cachedUserId);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    try {
      const list =
        entityType === "node"
          ? await api.listNodeComments(entityId)
          : await api.listPageComments(entityId);
      setComments(list);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [entityType, entityId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (cachedUserId) return;
    api
      .me()
      .then((user) => {
        cachedUserId = user.id;
        setMyId(user.id);
      })
      .catch(() => undefined);
  }, []);

  const submit = async () => {
    const text = body.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      const mentions = extractMentions(text, members);
      const created =
        entityType === "node"
          ? await api.createNodeComment(entityId, text, mentions)
          : await api.createPageComment(entityId, text, mentions);
      setComments((prev) => [...prev, created]);
      setBody("");
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (comment: Comment) => {
    if (!window.confirm("删除这条评论？")) return;
    try {
      await api.deleteComment(comment.id);
      setComments((prev) => prev.filter((item) => item.id !== comment.id));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const insertMention = (name: string) => {
    setBody((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}@${name} `);
    setPickerOpen(false);
    textRef.current?.focus();
  };

  return (
    <div className={`comment-panel ${compact ? "compact" : ""}`}>
      <div className="comment-head">
        <span>评论{comments.length > 0 ? ` (${comments.length})` : ""}</span>
        <span className="spacer" />
        <span className="muted tiny">@ 同事会收到通知</span>
      </div>

      <ul className="comment-list">
        {comments.map((comment) => (
          <li key={comment.id}>
            <div className="comment-meta">
              <strong>{comment.author_name}</strong>
              <span className="muted tiny">{formatTime(comment.created_at)}</span>
              {(comment.author_id && comment.author_id === myId) || canEdit ? (
                <button
                  type="button"
                  className="comment-del"
                  title="删除评论"
                  onClick={() => void remove(comment)}
                >
                  ✕
                </button>
              ) : null}
            </div>
            <p>{comment.body}</p>
            {comment.mention_names.length > 0 && (
              <span className="comment-mentions">@ {comment.mention_names.join("、")}</span>
            )}
          </li>
        ))}
        {comments.length === 0 && <li className="muted tiny">还没有评论</li>}
      </ul>

      {canEdit && (
        <div className="comment-compose">
          <textarea
            ref={textRef}
            rows={2}
            value={body}
            placeholder="写评论，输入 @ 可以提醒同事…"
            onChange={(event) => setBody(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                void submit();
              }
            }}
          />
          <div className="comment-actions">
            <div className="mention-wrap">
              <button type="button" className="ghost-btn sm" onClick={() => setPickerOpen((v) => !v)}>
                @ 提醒
              </button>
              {pickerOpen && (
                <div className="mention-menu">
                  {members.map((member) => (
                    <button
                      key={member.user_id}
                      type="button"
                      onClick={() => insertMention(member.display_name)}
                    >
                      <span className="dot" style={{ background: member.avatar_color }} />
                      {member.display_name}
                    </button>
                  ))}
                  {members.length === 0 && <span className="muted tiny">项目里还没有其他成员</span>}
                </div>
              )}
            </div>
            <span className="spacer" />
            <button
              type="button"
              className="primary-btn sm"
              disabled={busy || !body.trim()}
              onClick={() => void submit()}
            >
              {busy ? "发送中…" : "发表"}
            </button>
          </div>
        </div>
      )}
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}
