import { describe, expect, it } from "vitest";
import { COLLAPSED_TIMELINE_HEIGHT, isPresetLayout, splitHeightStyle } from "./split";

describe("splitHeightStyle", () => {
  it("收起时固定为一条工具栏的高度", () => {
    expect(splitHeightStyle("collapsed", 0.3)).toBe(`${COLLAPSED_TIMELINE_HEIGHT}px`);
  });

  it("满屏时交给 flex 填充剩余空间", () => {
    expect(splitHeightStyle("full", 0.3)).toBe("auto");
  });

  it("自适应用测量高度，自定义按比例渲染", () => {
    expect(splitHeightStyle("auto", 0.3, 264)).toBe("264px");
    expect(splitHeightStyle("custom", 0.42)).toBe("42%");
  });
});

describe("isPresetLayout", () => {
  it("只把三个预设视为可高亮的档位", () => {
    expect(isPresetLayout("collapsed")).toBe(true);
    expect(isPresetLayout("auto")).toBe(true);
    expect(isPresetLayout("full")).toBe(true);
    expect(isPresetLayout("custom")).toBe(false);
  });
});
