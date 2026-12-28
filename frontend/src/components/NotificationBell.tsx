import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { AppNotification } from "../types";

const KIND_LABEL: Record<AppNotification["kind"], string> = {
  mention: "@ 你",
  comment: "评论",
  assign: "指派",
};

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 点通知就整页跳到带参数的地址，App 会按 ?project=&node= 直接打开对应位置 */
function navigate(link: string) {
  if (!link) return;
  window.location.href = link;
}

export default function NotificationBell() {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    api
      .notifications(false)
      .then(setItems)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  const unread = items.filter((item) => !item.read_at).length;

  const markAll = async () => {
    await api.readNotifications({ all: true }).catch(() => undefined);
    setItems((prev) => prev.map((item) => ({ ...item, read_at: item.read_at ?? new Date().toISOString() })));
  };

  const openItem = async (item: AppNotification) => {
    if (!item.read_at) {
      await api.readNotifications({ ids: [item.id] }).catch(() => undefined);
      setItems((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, read_at: new Date().toISOString() } : row)),
      );
    }
    setOpen(false);
    navigate(item.link);
  };

  return (
    <div className="notif-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`icon-btn notif-btn ${unread > 0 ? "has-unread" : ""}`}
        title={unread > 0 ? `${unread} 条未读通知` : "通知"}
        onClick={() => setOpen((value) => !value)}
      >
        <span aria-hidden="true">🔔</span>
        {unread > 0 && <span className="notif-badge">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && (
        <div className="notif-menu">
          <div className="notif-menu-head">
            <span>通知</span>
            <span className="spacer" />
            {unread > 0 && (
              <button type="button" className="link-btn" onClick={() => void markAll()}>
                全部已读
              </button>
            )}
          </div>
          <ul>
            {items.slice(0, 20).map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={`notif-item ${item.read_at ? "" : "unread"}`}
                  onClick={() => void openItem(item)}
                >
                  <span className={`notif-kind ${item.kind}`}>{KIND_LABEL[item.kind]}</span>
                  <span className="notif-title">{item.title}</span>
                  {item.body && <span className="notif-body">{item.body}</span>}
                  <span className="notif-time">{formatTime(item.created_at)}</span>
                </button>
              </li>
            ))}
            {items.length === 0 && <li className="muted tiny notif-empty">还没有通知</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
