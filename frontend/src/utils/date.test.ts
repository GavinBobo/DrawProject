import { describe, expect, it } from "vitest";
import { addDays, diffDays, parseDate, shiftRange, toISODate } from "./date";

const d = (value: string) => parseDate(value)!;

describe("date helpers", () => {
  it("parses ISO dates as UTC midnights", () => {
    const parsed = d("2026-01-05");
    expect(parsed.toISOString()).toBe("2026-01-05T00:00:00.000Z");
    expect(toISODate(parsed)).toBe("2026-01-05");
  });

  it("counts whole days across month boundaries", () => {
    expect(diffDays(d("2026-02-05"), d("2026-01-05"))).toBe(31);
    expect(diffDays(d("2026-01-05"), d("2026-02-05"))).toBe(-31);
  });

  it("adds days without drifting across DST", () => {
    expect(toISODate(addDays(d("2026-03-01"), 31))).toBe("2026-04-01");
  });
});

describe("shiftRange (gantt drag)", () => {
  const start = d("2026-01-10");
  const end = d("2026-01-20");

  it("moves the whole bar", () => {
    const next = shiftRange("move", start, end, 5);
    expect(toISODate(next.start)).toBe("2026-01-15");
    expect(toISODate(next.end)).toBe("2026-01-25");
  });

  it("moves backwards", () => {
    const next = shiftRange("move", start, end, -4);
    expect(toISODate(next.start)).toBe("2026-01-06");
    expect(toISODate(next.end)).toBe("2026-01-16");
  });

  it("resizes the left edge", () => {
    const next = shiftRange("start", start, end, 3);
    expect(toISODate(next.start)).toBe("2026-01-13");
    expect(toISODate(next.end)).toBe("2026-01-20");
  });

  it("resizes the right edge", () => {
    const next = shiftRange("end", start, end, 3);
    expect(toISODate(next.start)).toBe("2026-01-10");
    expect(toISODate(next.end)).toBe("2026-01-23");
  });

  it("clamps the left edge at the end date", () => {
    const next = shiftRange("start", start, end, 30);
    expect(toISODate(next.start)).toBe("2026-01-20");
    expect(toISODate(next.end)).toBe("2026-01-20");
  });

  it("clamps the right edge at the start date", () => {
    const next = shiftRange("end", start, end, -30);
    expect(toISODate(next.start)).toBe("2026-01-10");
    expect(toISODate(next.end)).toBe("2026-01-10");
  });

  it("clamps instead of inverting a single-day bar", () => {
    const single = d("2026-02-01");
    const pushedRight = shiftRange("start", single, single, 5);
    expect(toISODate(pushedRight.start)).toBe("2026-02-01");
    expect(toISODate(pushedRight.end)).toBe("2026-02-01");
    const pushedLeft = shiftRange("end", single, single, -5);
    expect(toISODate(pushedLeft.start)).toBe("2026-02-01");
    expect(toISODate(pushedLeft.end)).toBe("2026-02-01");
  });

  it("extends a single-day bar when dragged outward", () => {
    const single = d("2026-02-01");
    const earlier = shiftRange("start", single, single, -2);
    expect(toISODate(earlier.start)).toBe("2026-01-30");
    expect(toISODate(earlier.end)).toBe("2026-02-01");
    const later = shiftRange("end", single, single, 2);
    expect(toISODate(later.start)).toBe("2026-02-01");
    expect(toISODate(later.end)).toBe("2026-02-03");
  });
});
