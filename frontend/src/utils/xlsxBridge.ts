/**
 * Univer 快照 ↔ xlsx 的桥。
 * Univer 1.x 的官方 xlsx 交换是 pro 包，这里用 SheetJS 自己转一层：
 * 值、公式、合并单元格能来回，样式不保证（够用且不引入闭源依赖）。
 */
import * as XLSX from "xlsx";

interface UniverCell {
  v?: string | number | boolean;
  f?: string;
  p?: unknown;
  s?: string;
}

interface UniverSheet {
  id?: string;
  name?: string;
  rowCount?: number;
  columnCount?: number;
  cellData?: Record<string, Record<string, UniverCell>>;
  mergeData?: { startRow: number; startColumn: number; endRow: number; endColumn: number }[];
}

export interface UniverSnapshot {
  id?: string;
  name?: string;
  sheetOrder?: string[];
  sheets?: Record<string, UniverSheet>;
  [key: string]: unknown;
}

const MAX_ROWS = 500;
const MAX_COLS = 60;

function cellValue(cell: UniverCell): string | number | boolean | undefined {
  if (cell.v !== undefined && cell.v !== null) return cell.v;
  if (cell.p) return undefined;
  return undefined;
}

/** 把 Univer 快照导成 xlsx 并触发下载 */
export function downloadSnapshotAsXlsx(snapshot: UniverSnapshot, filename: string) {
  const wb = XLSX.utils.book_new();
  const order = snapshot.sheetOrder ?? Object.keys(snapshot.sheets ?? {});
  for (const sheetId of order) {
    const sheet = snapshot.sheets?.[sheetId];
    if (!sheet) continue;
    const ws: XLSX.WorkSheet = {};
    let maxRow = 0;
    let maxCol = 0;
    for (const [rowKey, row] of Object.entries(sheet.cellData ?? {})) {
      const r = Number(rowKey);
      for (const [colKey, cell] of Object.entries(row ?? {})) {
        const c = Number(colKey);
        if (!cell) continue;
        const addr = XLSX.utils.encode_cell({ r, c });
        const value = cellValue(cell);
        if (cell.f) {
          ws[addr] = { t: typeof value === "number" ? "n" : "s", f: cell.f, v: value ?? 0 };
        } else if (typeof value === "number") {
          ws[addr] = { t: "n", v: value };
        } else if (typeof value === "boolean") {
          ws[addr] = { t: "b", v: value };
        } else if (value !== undefined) {
          ws[addr] = { t: "s", v: String(value) };
        }
        if (value !== undefined || cell.f) {
          maxRow = Math.max(maxRow, r);
          maxCol = Math.max(maxCol, c);
        }
      }
    }
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxRow, c: maxCol } });
    if (sheet.mergeData?.length) {
      ws["!merges"] = sheet.mergeData.map((m) => ({
        s: { r: m.startRow, c: m.startColumn },
        e: { r: m.endRow, c: m.endColumn },
      }));
    }
    XLSX.utils.book_append_sheet(wb, ws, (sheet.name || "Sheet").slice(0, 31));
  }
  XLSX.writeFile(wb, filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`);
}

/**
 * 把 xlsx 读成 Univer 快照（值 + 公式 + 合并）。
 * 一个项目页就是一张表，所以只取工作簿里的第一个工作表。
 */
export function snapshotFromXlsx(buffer: ArrayBuffer, title: string): UniverSnapshot {
  const wb = XLSX.read(buffer, { type: "array", cellFormula: true, cellDates: false });
  const sheets: Record<string, UniverSheet> = {};
  const sheetOrder: string[] = [];
  wb.SheetNames.slice(0, 1).forEach((name) => {
    const ws = wb.Sheets[name];
    const range = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]) : null;
    const cellData: Record<string, Record<string, UniverCell>> = {};
    let maxRow = 0;
    let maxCol = 0;
    if (range) {
      for (let r = range.s.r; r <= Math.min(range.e.r, MAX_ROWS); r += 1) {
        for (let c = range.s.c; c <= Math.min(range.e.c, MAX_COLS); c += 1) {
          const addr = XLSX.utils.encode_cell({ r, c });
          const cell = ws[addr] as XLSX.CellObject | undefined;
          if (!cell || (cell.v === undefined && !cell.f)) continue;
          const data: UniverCell = {};
          if (cell.f) {
            data.f = cell.f;
            if (cell.v !== undefined) data.v = cell.v as string | number | boolean;
          } else if (cell.t === "n" && typeof cell.v === "number") {
            data.v = cell.v;
          } else if (cell.t === "b") {
            data.v = Boolean(cell.v);
          } else {
            data.v = cell.w ?? String(cell.v ?? "");
          }
          (cellData[r] ??= {})[c] = data;
          maxRow = Math.max(maxRow, r);
          maxCol = Math.max(maxCol, c);
        }
      }
    }
    const id = `sheet-1`;
    sheets[id] = {
      id,
      name,
      rowCount: Math.max(maxRow + 30, 100),
      columnCount: Math.max(maxCol + 10, 26),
      cellData,
      mergeData: (ws["!merges"] ?? []).map((m) => ({
        startRow: m.s.r,
        startColumn: m.s.c,
        endRow: m.e.r,
        endColumn: m.e.c,
      })),
    };
    sheetOrder.push(id);
  });
  return {
    id: `wb-${Date.now()}`,
    name: title,
    sheetOrder,
    sheets,
    appVersion: "0.0.0",
    locale: "zhCN",
    styles: {},
  };
}

/** 只保留第一个工作表，保证「一个页面 = 一张表」 */
export function singleSheetSnapshot(snapshot: UniverSnapshot): UniverSnapshot {
  const firstId = snapshot.sheetOrder?.[0];
  const first = firstId ? snapshot.sheets?.[firstId] : undefined;
  if (!firstId || !first) {
    return emptySnapshot(snapshot.name || "Sheet1");
  }
  return { ...snapshot, sheetOrder: [firstId], sheets: { [firstId]: first } };
}

/** 空白工作簿快照 */
export function emptySnapshot(title: string): UniverSnapshot {
  const id = `sheet-${Date.now()}`;
  return {
    id: `wb-${Date.now()}`,
    name: title,
    sheetOrder: [id],
    sheets: { [id]: { id, name: "Sheet1", rowCount: 200, columnCount: 26, cellData: {} } },
    appVersion: "0.0.0",
    locale: "zhCN",
    styles: {},
  };
}
