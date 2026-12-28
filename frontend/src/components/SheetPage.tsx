import { LocaleType, createUniver } from "@univerjs/presets";
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import SheetsCoreZhCN from "@univerjs/preset-sheets-core/locales/zh-CN";
import "@univerjs/preset-sheets-core/lib/index.css";
import { useEffect, useRef, useState } from "react";
import type { PageDetail } from "../types";
import {
  downloadSnapshotAsXlsx,
  emptySnapshot,
  singleSheetSnapshot,
  snapshotFromXlsx,
  type UniverSnapshot,
} from "../utils/xlsxBridge";

interface Props {
  page: PageDetail;
  canEdit: boolean;
  onSave?: (content: Record<string, unknown>) => Promise<void> | void;
  readOnlyHint?: string;
  onComments?: () => void;
  commentCount?: number;
}

type SaveState = "idle" | "saving" | "saved" | "error";

const SAVE_DELAY = 1200;

function snapshotOf(page: PageDetail): UniverSnapshot | null {
  const content = page.content as UniverSnapshot | undefined;
  return content && Array.isArray(content.sheetOrder) ? content : null;
}

export default function SheetPage({
  page,
  canEdit,
  onSave,
  readOnlyHint,
  onComments,
  commentCount,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<ReturnType<typeof createUniver>["univerAPI"] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const timer = useRef<number | null>(null);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const [state, setState] = useState<SaveState>("idle");
  /** 导入后要用「刚读进来的快照」重建工作簿，不能等父组件重新拉一次 */
  const [localSnapshot, setLocalSnapshot] = useState<UniverSnapshot | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const { univer, univerAPI } = createUniver({
      locale: LocaleType.ZH_CN,
      locales: { [LocaleType.ZH_CN]: SheetsCoreZhCN },
      // 一个页面就是一张表：关掉底部子表页签栏，避免在页里再套一层「工作表」
      presets: [UniverSheetsCorePreset({ container: host, footer: { sheetBar: false } })],
    });
    apiRef.current = univerAPI;
    const snapshot = singleSheetSnapshot(
      localSnapshot ?? snapshotOf(page) ?? emptySnapshot(page.title),
    );
    univerAPI.createWorkbook(snapshot as never);
    if (!canEdit) univerAPI.getActiveWorkbook()?.setEditable(false);
    return () => {
      apiRef.current = null;
      univer.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id, localSnapshot, canEdit]);

  // 任何编辑动作之后延时保存整份快照
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !canEdit) return;
    const markDirty = () => {
      setState("saving");
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        const snapshot = apiRef.current?.getActiveWorkbook()?.save();
        if (!snapshot) {
          setState("idle");
          return;
        }
        Promise.resolve(saveRef.current?.(snapshot as unknown as Record<string, unknown>))
          .then(() => setState("saved"))
          .catch(() => setState("error"));
      }, SAVE_DELAY);
    };
    host.addEventListener("keyup", markDirty);
    host.addEventListener("mouseup", markDirty);
    return () => {
      host.removeEventListener("keyup", markDirty);
      host.removeEventListener("mouseup", markDirty);
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [page.id, localSnapshot, canEdit]);

  const handleExport = () => {
    const snapshot = apiRef.current?.getActiveWorkbook()?.save();
    if (!snapshot) return;
    downloadSnapshotAsXlsx(snapshot as unknown as UniverSnapshot, page.title || "表格");
  };

  const handleImport = async (file: File) => {
    if (!canEdit) return;
    const buffer = await file.arrayBuffer();
    const snapshot = snapshotFromXlsx(buffer, page.title);
    await Promise.resolve(saveRef.current?.(snapshot as unknown as Record<string, unknown>));
    setState("saved");
    setLocalSnapshot(snapshot);
  };

  const hint =
    readOnlyHint ??
    (state === "saving" ? "保存中…" : state === "error" ? "保存失败" : state === "saved" ? "已保存" : "自动保存");

  return (
    <div className="sheet-page">
      <div className="sheet-toolbar">
        <span className="doc-title">{page.title}</span>
        <span className={`doc-save ${state}`}>{hint}</span>
        <span className="spacer" />
        {onComments && (
          <button type="button" className="ghost-btn sm" onClick={onComments}>
            评论{commentCount ? ` ${commentCount}` : ""}
          </button>
        )}
        {canEdit && (
          <>
            <button type="button" className="ghost-btn sm" onClick={() => fileRef.current?.click()}>
              导入 xlsx
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void handleImport(file);
              }}
            />
          </>
        )}
        <button type="button" className="ghost-btn sm" onClick={handleExport}>
          导出 xlsx
        </button>
      </div>
      <div className="sheet-host" ref={hostRef} />
    </div>
  );
}
