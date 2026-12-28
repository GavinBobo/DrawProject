/**
 * 主题：默认浅色（Astryx Neutral），可切深色（Astryx Gothic）。
 * 只切换 <html data-theme>，所有配色由 styles.css 的语义令牌接管。
 */
export type Theme = "dark" | "light";

/** 只记录用户显式切换过的选择；首次访问一律用默认主题。 */
const STORAGE_KEY = "pfb.theme.v2";

export function getStoredTheme(): Theme {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "light" || value === "dark") return value;
  } catch {
    /* localStorage 不可用时退回默认值 */
  }
  return "light";
}

export function applyTheme(theme: Theme, persist = true) {
  document.documentElement.dataset.theme = theme;
  if (!persist) return;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* 忽略持久化失败 */
  }
}

export function initTheme() {
  applyTheme(getStoredTheme(), false);
}

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}
