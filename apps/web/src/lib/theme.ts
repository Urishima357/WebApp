import { useLayoutEffect, useState } from "react";

export type Theme = "light" | "dark";
const storageKey = "garasi-theme";

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => {
    try { return localStorage.getItem(storageKey) === "dark" ? "dark" : "light"; }
    catch { return "light"; }
  });
  useLayoutEffect(() => {
    try { localStorage.setItem(storageKey, theme); } catch { /* The theme still works without storage. */ }
  }, [theme]);
  return { theme, toggle: () => setTheme((value) => value === "light" ? "dark" : "light") };
}
