import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import CommentPanel from "../components/CommentPanel";
import DocPage from "../components/DocPage";
import PageTabs from "../components/PageTabs";
import type { Member, PageDetail, PageKind, PageMeta } from "../types";
import BoardPage from "./BoardPage";

/** 表格引擎比较重，按需加载，别拖慢看板首屏 */
const SheetPage = lazy(() => import("../components/SheetPage"));

interface Props {
  projectId: string;
  canEditHint: boolean;
  onExit: () => void;
  initialPageId?: string | null;
  initialNodeId?: string | null;
}

const DEFAULT_TITLE: Record<Exclude<PageKind, "board">, string> = {
  doc: "未命名文档",
  sheet: "未命名表格",
};

export default function WorkspacePage({
  projectId,
  canEditHint,
  onExit,
  initialPageId,
  initialNodeId,
}: Props) {
  const [pages, setPages] = useState<PageMeta[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PageDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [canEdit, setCanEdit] = useState(canEditHint);
  const [commentsOpen, setCommentsOpen] = useState(false);

  // 深链进来时先信任调用方，再以后端返回的角色为准
  useEffect(() => {
    api
      .getProject(projectId)
      .then((project) => setCanEdit(project.role !== "viewer"))
      .catch(() => undefined);
    api
      .listMembers(projectId)
      .then(setMembers)
      .catch(() => undefined);
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    api
      .listPages(projectId)
      .then((list) => {
        if (cancelled) return;
        setPages(list);
        setActiveId((prev) => {
          if (prev) return prev;
          if (initialPageId && list.some((page) => page.id === initialPageId)) return initialPageId;
          return list[0]?.id ?? null;
        });
      })
      .catch((err) => !cancelled && setError((err as Error).message));
    return () => {
      cancelled = true;
    };
  }, [projectId, initialPageId]);

  const active = useMemo(
    () => pages?.find((page) => page.id === activeId) ?? null,
    [pages, activeId],
  );

  // 只跟着「页码 + 类型」变，别跟着列表对象走：保存后刷新列表会重挂编辑器、丢焦点
  const activeIdForLoad = active?.id ?? null;
  const activeKind = active?.kind ?? null;
  useEffect(() => {
    if (!activeIdForLoad || !activeKind || activeKind === "board") {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetail(null);
    api
      .getPage(activeIdForLoad)
      .then((page) => !cancelled && setDetail(page))
      .catch((err) => !cancelled && setError((err as Error).message));
    return () => {
      cancelled = true;
    };
  }, [activeIdForLoad, activeKind]);

  const saveContent = useCallback(
    async (content: Record<string, unknown>) => {
      if (!active || active.kind === "board") return;
      await api.updatePage(active.id, { content });
    },
    [active],
  );

  const handleCreate = useCallback(
    async (kind: Exclude<PageKind, "board">) => {
      try {
        const created = await api.createPage(projectId, kind, DEFAULT_TITLE[kind]);
        setPages((prev) => (prev ? [...prev, created] : [created]));
        setActiveId(created.id);
      } catch (err) {
        setError((err as Error).message);
      }
    },
    [projectId],
  );

  const handleRename = useCallback(async (id: string, title: string) => {
    try {
      const updated = await api.updatePage(id, { title });
      setPages((prev) =>
        prev ? prev.map((page) => (page.id === id ? { ...page, title: updated.title } : page)) : prev,
      );
      // 页面标题同时显示在编辑器顶部，别让那块停留在旧名字
      setDetail((prev) => (prev && prev.id === id ? { ...prev, title: updated.title } : prev));
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  const handleDelete = useCallback(
    async (id: string) => {
      const page = pages?.find((item) => item.id === id);
      if (!page) return;
      if (!window.confirm(`删除「${page.title}」？内容将一并删除，无法恢复。`)) return;
      try {
        await api.deletePage(id);
        setPages((prev) => {
          const next = (prev ?? []).filter((item) => item.id !== id);
          if (activeId === id) setActiveId(next[0]?.id ?? null);
          return next;
        });
      } catch (err) {
        setError((err as Error).message);
      }
    },
    [pages, activeId],
  );

  const handleMove = useCallback(
    async (id: string, dir: -1 | 1) => {
      if (!pages) return;
      const movable = pages.filter((page) => page.kind !== "board");
      const index = movable.findIndex((page) => page.id === id);
      const target = index + dir;
      if (index < 0 || target < 0 || target >= movable.length) return;
      const reordered = [...movable];
      [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
      const next = [...reordered];
      setPages(next);
      try {
        const saved = await api.reorderPages(projectId, reordered.map((page) => page.id));
        setPages(saved);
      } catch (err) {
        setError((err as Error).message);
      }
    },
    [pages, projectId],
  );

  if (error && !pages) {
    return (
      <div className="auth">
        <div className="auth-card">
          <h2 style={{ margin: 0 }}>打不开这个项目</h2>
          <p className="muted">{error}</p>
          <button type="button" className="primary-btn" onClick={onExit}>
            返回项目列表
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="workspace">
      <div className="workspace-body">
        {!active || !pages ? (
          <div className="board loading">
            <div className="spinner" />
            正在加载…
          </div>
        ) : active.kind === "board" ? (
          <BoardPage projectId={projectId} onExit={onExit} initialNodeId={initialNodeId} />
        ) : !detail ? (
          <div className="board loading">
            <div className="spinner" />
            正在打开「{active.title}」…
          </div>
        ) : active.kind === "doc" ? (
          <DocPage
            page={detail}
            canEdit={canEdit}
            onSave={saveContent}
            onComments={() => setCommentsOpen(true)}
          />
        ) : (
          <Suspense
            fallback={
              <div className="board loading">
                <div className="spinner" />
                正在加载表格引擎…
              </div>
            }
          >
            <SheetPage
              page={detail}
              canEdit={canEdit}
              onSave={saveContent}
              onComments={() => setCommentsOpen(true)}
            />
          </Suspense>
        )}
      </div>
      {commentsOpen && active && active.kind !== "board" && (
        <aside className="page-comments">
          <div className="page-comments-head">
            <span>{active.title}</span>
            <span className="spacer" />
            <button type="button" className="icon-btn" onClick={() => setCommentsOpen(false)} title="关闭">
              ✕
            </button>
          </div>
          <CommentPanel
            entityType="page"
            entityId={active.id}
            members={members}
            canEdit={canEdit}
            compact
          />
        </aside>
      )}
      {pages && (
        <PageTabs
          pages={pages}
          activeId={activeId}
          canEdit={canEdit}
          onSelect={setActiveId}
          onCreate={(kind) => void handleCreate(kind)}
          onRename={(id, title) => void handleRename(id, title)}
          onDelete={(id) => void handleDelete(id)}
          onMove={(id, dir) => void handleMove(id, dir)}
        />
      )}
    </div>
  );
}
