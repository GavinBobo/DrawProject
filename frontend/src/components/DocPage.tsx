import { Placeholder } from "@tiptap/extension-placeholder";
import { EditorContent, useEditor } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { useEffect, useRef, useState } from "react";
import type { PageDetail } from "../types";

interface Props {
  page: PageDetail;
  canEdit: boolean;
  /** 自动保存：内容变了以后延迟回调，父组件负责落库 */
  onSave?: (content: Record<string, unknown>) => Promise<void> | void;
  /** 分享页用：只读，不显示保存状态 */
  readOnlyHint?: string;
  /** 打开页面级评论面板 */
  onComments?: () => void;
  commentCount?: number;
}

const SAVE_DELAY = 800;

type SaveState = "idle" | "saving" | "saved" | "error";

export default function DocPage({
  page,
  canEdit,
  onSave,
  readOnlyHint,
  onComments,
  commentCount,
}: Props) {
  const [state, setState] = useState<SaveState>("idle");
  const timer = useRef<number | null>(null);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const pageIdRef = useRef(page.id);
  pageIdRef.current = page.id;

  const editor = useEditor({
    extensions: [
      StarterKit,
      Placeholder.configure({ placeholder: "开始写点什么…支持标题、列表、引用、代码块" }),
    ],
    content: (page.content as { type?: string } | undefined)?.type ? page.content : { type: "doc", content: [{ type: "paragraph" }] },
    editable: canEdit,
    editorProps: {
      attributes: { class: "doc-editor doc-prose" },
    },
    onUpdate: ({ editor: instance }) => {
      if (!canEdit) return;
      setState("saving");
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        const json = instance.getJSON() as Record<string, unknown>;
        Promise.resolve(saveRef.current?.(json))
          .then(() => setState("saved"))
          .catch(() => setState("error"));
      }, SAVE_DELAY);
    },
  });

  // 切换页面时把内容换成新页面的
  useEffect(() => {
    if (!editor) return;
    const next = page.content as { type?: string } | undefined;
    editor.commands.setContent(
      next?.type ? page.content : { type: "doc", content: [{ type: "paragraph" }] },
      { emitUpdate: false },
    );
    setState("idle");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id, editor]);

  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  const hint =
    readOnlyHint ??
    (state === "saving" ? "保存中…" : state === "error" ? "保存失败" : state === "saved" ? "已保存" : "自动保存");

  return (
    <div className="doc-page">
      <div className="doc-toolbar">
        <span className="doc-title">{page.title}</span>
        <span className="spacer" />
        {onComments && (
          <button type="button" className="ghost-btn sm" onClick={onComments}>
            评论{commentCount ? ` ${commentCount}` : ""}
          </button>
        )}
        <span className={`doc-save ${state}`}>{hint}</span>
      </div>
      <div className="doc-scroll">
        <div className="doc-sheet">
          <EditorContent editor={editor} />
        </div>
      </div>
    </div>
  );
}
