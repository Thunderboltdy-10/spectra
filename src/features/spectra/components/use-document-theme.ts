"use client";

import { useEffect, useState } from "react";
import type { WidgetTheme } from "../widgets/widget-document";

function readTheme(): WidgetTheme {
  if (typeof document === "undefined") return "light";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

/** The app's light or dark mode, following the theme toggle. */
export function useDocumentTheme(): WidgetTheme {
  const [theme, setTheme] = useState<WidgetTheme>(readTheme);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(readTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return theme;
}
