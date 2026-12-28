import { useEffect, useRef, useState } from "react";
import type { PageKind, PageMeta } from "../types";

const KIND_ICON: Record<PageKind, string> = {
  board: "◧",
  doc: "▤",
  sheet: "▥",
};

const KIND_LABEL: Record<PageKind, string> = {
  board: "看板",
  doc: "文档",
  sheet: "表格",
};

interface Props {
  pages: PageMeta[];
  activeId: string | null;
  canEdit: boolean;
  onSelect: (id: string) => void;
  onCreate: (kind: Exclude<PageKind, "board">) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
}

interface MenuState {
  id: string;
  x: number;
  y: number;
}

export default function PageTabs({
  pages,
  activeId,
  canEdit,
  onSelect,
  onCreate,
  onRename,
  onDelete,
  onMove,
}: Props) {
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [editing, setEditing] = useState<{ id: string; draft: string } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!adding && !menu) return;
    const close = () => {
      setAdding(false);
      setMenu(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [adding, menu]);

  const commitRename = () => {
    if (!editing) return;
    const title = editing.draft.trim();
    if (title) onRename(editing.id, title);
    setEditing(null);
  };

  return (
    <div className="page-tabs" ref={listRef}>
      <div className="page-tabs-scroll">
        {pages.map((page) => {
          const isActive = page.id === activeId;
          const isBoard = page.kind === "board";
          if (editing?.id === page.id) {
            return (
              <div key={page.id} className="page-tab editing">
                <input
                  autoFocus
                  value={editing.draft}
                  onChange={(event) => setEditing({ id: page.id, draft: event.target.value })}
                  onBlur={commitRename}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") commitRename();
                    if (event.key === "Escape") setEditing(null);
                  }}
                />
              </div>
            );
          }
          return (
            <button
              key={page.id}
              type="button"
              className={`page-tab ${isActive ? "active" : ""} ${isBoard ? "is-board" : ""}`}
              onClick={() => onSelect(page.id)}
              onDoubleClick={() => {
                if (canEdit && !isBoard) setEditing({ id: page.id, draft: page.title });
              }}
              onContextMenu={(event) => {
                if (!canEdit) return;
                event.preventDefault();
                const rect = listRef.current?.getBoundingClientRect();
                setMenu({
                  id: page.id,
                  x: event.clientX - (rect?.left ?? 0),
                  y: 8,
                });
              }}
              title={isBoard ? "项目看板（首页，不可删除）" : `${KIND_LABEL[page.kind]} · ${page.title}`}
            >
              <span className="page-tab-icon" aria-hidden="true">
                {KIND_ICON[page.kind]}
              </span>
              <span className="page-tab-title ellipsis">{page.title}</span>
            </button>
          );
        })}
      </div>

      {canEdit && (
        <div className="page-tabs-add">
          <button
            type="button"
            className="page-add-btn"
            title="新建页面"
            onMouseDown={(event) => {
              event.stopPropagation();
              setAdding((prev) => !prev);
            }}
          >
            ＋
          </button>
          {adding && (
            <div className="page-add-menu" onMouseDown={(event) => event.stopPropagation()}>
              <button
                type="button"
                onClick={() => {
                  onCreate("doc");
                  setAdding(false);
                }}
              >
                <span aria-hidden="true">▤</span> 在线文档
              </button>
              <button
                type="button"
                onClick={() => {
                  onCreate("sheet");
                  setAdding(false);
                }}
              >
                <span aria-hidden="true">▥</span> 在线表格
              </button>
            </div>
          )}
        </div>
      )}

      {menu && (
        <div
          className="page-tab-menu"
          style={{ left: menu.x }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          {pages.find((p) => p.id === menu.id)?.kind !== "board" && (
            <>
              <button
                type="button"
                onClick={() => {
                  const page = pages.find((p) => p.id === menu.id);
                  if (page) setEditing({ id: page.id, draft: page.title });
                  setMenu(null);
                }}
              >
                重命名
              </button>
              <button
                type="button"
                onClick={() => {
                  onMove(menu.id, -1);
                  setMenu(null);
                }}
              >
                左移
              </button>
              <button
                type="button"
                onClick={() => {
                  onMove(menu.id, 1);
                  setMenu(null);
                }}
              >
                右移
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  onDelete(menu.id);
                  setMenu(null);
                }}
              >
                删除页面
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
