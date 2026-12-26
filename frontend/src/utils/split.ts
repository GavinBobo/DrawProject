/** 时间轴高度预设：收起 / 自适应内容 / 满屏 + 手动拖拽后的自定义比例 */
export type TimelineLayout = "collapsed" | "auto" | "full" | "custom";

/** 收起时只保留工具栏一条，约等于一行按钮的高度 */
export const COLLAPSED_TIMELINE_HEIGHT = 40;
export const DEFAULT_AUTO_HEIGHT = 320;

export function splitHeightStyle(
  mode: TimelineLayout,
  ratio: number,
  autoHeight = DEFAULT_AUTO_HEIGHT,
): string {
  if (mode === "collapsed") return `${COLLAPSED_TIMELINE_HEIGHT}px`;
  /** 满屏交给 flex 填充剩余空间，避免把上方工具栏挤扁 */
  if (mode === "full") return "auto";
  if (mode === "auto") return `${autoHeight}px`;
  return `${ratio * 100}%`;
}

export function isPresetLayout(mode: TimelineLayout): mode is Exclude<TimelineLayout, "custom"> {
  return mode === "collapsed" || mode === "auto" || mode === "full";
}
