import { useState } from "react";
import { applyTheme, currentTheme, type Theme } from "../theme";

export default function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => currentTheme());

  const toggle = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    applyTheme(next);
    setTheme(next);
  };

  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={toggle}
      title={theme === "dark" ? "切换到浅色（Astryx Neutral）" : "切换到深色（Astryx Gothic）"}
    >
      <span aria-hidden="true">{theme === "dark" ? "◐" : "◑"}</span>
      {theme === "dark" ? "深色" : "浅色"}
    </button>
  );
}
