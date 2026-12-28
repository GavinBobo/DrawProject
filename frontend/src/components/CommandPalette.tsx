import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { applyTheme, currentTheme } from "../theme";
import type { SearchResult } from "../types";

interface Props {
  open: boolean;
  projectId: string | null;
  canEdit: boolean;
  onClose: () => void;
  onOpenHelp: () => void;
  onThemeChange: () => void;
}

interface Row {
  key: string;
  group: string;
  icon: string;
  title: string;
  meta?: string;
  run: () => void;
}

const NODE_LABEL: Record<string, string> = { task: "任务", lane: "列", milestone: "里程碑" };
const KIND_LABEL: Record<string, string> = { doc: "文档", sheet: "表格", board: "看板" };
const STATUS_LABEL: Record<string, string> = {
  todo: "未开始",
  doing: "进行中",
  blocked: "受阻",
  done: "已完成",
};

export default function CommandPalette({
  open,
  projectId,
  canEdit,
  onClose,
  onOpenHelp,
  onThemeChange,
}: Props) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setResult(null);
    setCursor(0);
    window.setTimeout(() => inputRef.current?.focus(), 30);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const keyword = query.trim();
    if (timer.current) window.clearTimeout(timer.current);
    if (!keyword) {
      setResult(null);
      return;
    }
    timer.current = window.setTimeout(() => {
      api
        .search(keyword)
        .then(setResult)
        .catch(() => setResult(null));
    }, 220);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [query, open]);

  const go = useCallback(
    (url: string) => {
      onClose();
      window.location.href = url;
    },
    [onClose],
  );

  const rows = useMemo<Row[]>(() => {
    const list: Row[] = [];
    const keyword = query.trim();
    if (!keyword) {
      if (projectId && canEdit) {
        list.push({
          key: "act-doc",
          group: "快捷操作",
          icon: "▤",
          title: "新建在线文档",
          meta: "在当前项目里加一个文档页签",
          run: async () => {
            try {
              const created = await api.createPage(projectId, "doc", "未命名文档");
              go(`/?project=${projectId}&page=${created.id}`);
            } catch {
              onClose();
            }
          },
        });
        list.push({
          key: "act-sheet",
          group: "快捷操作",
          icon: "▥",
          title: "新建在线表格",
          meta: "在当前项目里加一个表格页签",
          run: async () => {
            try {
              const created = await api.createPage(projectId, "sheet", "未命名表格");
              go(`/?project=${projectId}&page=${created.id}`);
            } catch {
              onClose();
            }
          },
        });
      }
      if (projectId) {
        list.push({
          key: "act-board",
          group: "快捷操作",
          icon: "◧",
          title: "回到项目看板",
          meta: "打开甘特 + 关系画布",
          run: () => go(`/?project=${projectId}`),
        });
      }
      list.push({
        key: "act-theme",
        group: "快捷操作",
        icon: "◐",
        title: currentTheme() === "dark" ? "切换到浅色主题" : "切换到深色主题",
        run: () => {
          applyTheme(currentTheme() === "dark" ? "light" : "dark");
          onThemeChange();
          onClose();
        },
      });
      list.push({
        key: "act-help",
        group: "快捷操作",
        icon: "?",
        title: "查看快捷键与手势",
        run: () => {
          onClose();
          onOpenHelp();
        },
      });
      return list;
    }

    for (const hit of result?.nodes ?? []) {
      list.push({
        key: `node-${hit.id}`,
        group: "任务与列",
        icon: hit.node_type === "lane" ? "▤" : "◆",
        title: hit.title,
        meta: [
          hit.project_name,
          NODE_LABEL[hit.node_type],
          hit.status ? STATUS_LABEL[hit.status] : null,
          hit.start_date,
        ]
          .filter(Boolean)
          .join(" · ") as string,
        run: () => go(`/?project=${hit.project_id}&node=${hit.id}`),
      });
    }
    for (const hit of result?.pages ?? []) {
      list.push({
        key: `page-${hit.id}`,
        group: "页面",
        icon: hit.kind === "sheet" ? "▥" : "▤",
        title: hit.title,
        meta: [hit.project_name, KIND_LABEL[hit.kind], hit.snippet].filter(Boolean).join(" · "),
        run: () => go(`/?project=${hit.project_id}&page=${hit.id}`),
      });
    }
    return list;
  }, [query, result, projectId, canEdit, go, onClose, onOpenHelp, onThemeChange]);

  useEffect(() => {
    setCursor(0);
  }, [rows.length]);

  if (!open) return null;

  const active = rows[Math.min(cursor, rows.length - 1)];

  return (
    <div className="cmdk-mask" onMouseDown={onClose}>
      <div className="cmdk" onMouseDown={(event) => event.stopPropagation()}>
        <div className="cmdk-input">
          <span aria-hidden="true">⌘</span>
          <input
            ref={inputRef}
            value={query}
            placeholder="搜索任务、列、文档、表格内容…"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                onClose();
                return;
              }
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setCursor((value) => Math.min(value + 1, rows.length - 1));
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setCursor((value) => Math.max(value - 1, 0));
              }
              if (event.key === "Enter" && active) {
                event.preventDefault();
                void active.run();
              }
            }}
          />
          <span className="cmdk-hint">Esc 关闭</span>
        </div>
        <ul className="cmdk-list">
          {rows.map((row, index) => (
            <li key={row.key}>
              <button
                type="button"
                className={`cmdk-row ${index === cursor ? "active" : ""}`}
                onMouseEnter={() => setCursor(index)}
                onClick={() => void row.run()}
              >
                <span className="cmdk-icon" aria-hidden="true">
                  {row.icon}
                </span>
                <span className="cmdk-text">
                  <span className="cmdk-title">{row.title}</span>
                  {row.meta && <span className="cmdk-meta">{row.meta}</span>}
                </span>
                <span className="cmdk-group">{row.group}</span>
              </button>
            </li>
          ))}
          {query.trim() && rows.length === 0 && (
            <li className="cmdk-empty">没找到匹配的内容</li>
          )}
        </ul>
      </div>
    </div>
  );
}
