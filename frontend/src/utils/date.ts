export const DAY = 86_400_000;

export function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(Date.UTC(y, m - 1, d));
}

export function toISODate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function diffDays(a: Date, b: Date): number {
  return Math.round((a.getTime() - b.getTime()) / DAY);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY);
}

export function todayUTC(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

export function formatShort(value: string | null | undefined): string {
  const d = parseDate(value);
  if (!d) return "—";
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

export function monthLabel(year: number, month: number): string {
  return `${year}年${month}月`;
}

export function overlaps(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return aStart.getTime() <= bEnd.getTime() && aEnd.getTime() >= bStart.getTime();
}

export type ShiftMode = "move" | "start" | "end";

/**
 * Compute the new [start, end] range when a gantt bar is dragged by `deltaDays`.
 * - move:  whole bar shifts
 * - start: left edge moves, never past the end
 * - end:   right edge moves, never before the start
 */
export function shiftRange(
  mode: ShiftMode,
  baseStart: Date,
  baseEnd: Date,
  deltaDays: number,
): { start: Date; end: Date } {
  if (mode === "move") {
    return { start: addDays(baseStart, deltaDays), end: addDays(baseEnd, deltaDays) };
  }
  if (mode === "start") {
    const start = addDays(baseStart, deltaDays);
    return { start: start > baseEnd ? baseEnd : start, end: baseEnd };
  }
  const end = addDays(baseEnd, deltaDays);
  return { start: baseStart, end: end < baseStart ? baseStart : end };
}

export function daysToDate(value: string | null | undefined): Date | null {
  return parseDate(value);
}
