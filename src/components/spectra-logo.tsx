"use client";

import { useEffect } from "react";
import { MARK_POSE, PRISM_PALETTES, prismSvg } from "@/features/spectra/life/prism";

/**
 * The tab icon is the prism at rest, plain: no status dot, whatever Spectra is
 * doing. Drawn from the same display list as the live prism (`prismSvg`), so
 * the favicon is never a different object; it follows the system's light or
 * dark.
 *
 * The page's own icon links belong to React (Next's metadata): removing them
 * broke the next page change, which deletes them itself. This link is added
 * after them instead, and kept last, which is the one the browser shows.
 */
export function DynamicFavicon() {
  useEffect(() => {
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"][data-spectra]') ?? document.createElement("link");
    link.rel = "icon";
    link.dataset.spectra = "true";
    const keepLast = () => {
      const icons = document.head.querySelectorAll('link[rel="icon"]');
      if (icons[icons.length - 1] !== link) document.head.appendChild(link);
    };
    const render = () => {
      const svg = prismSvg(MARK_POSE, { size: 64, palette: dark.matches ? PRISM_PALETTES.dark : PRISM_PALETTES.light, detail: "mark" });
      link.type = "image/svg+xml";
      link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
      keepLast();
    };

    render();
    // A page change puts its icon links back; this one goes after them again.
    const watch = new MutationObserver(keepLast);
    watch.observe(document.head, { childList: true });
    dark.addEventListener("change", render);
    return () => {
      watch.disconnect();
      dark.removeEventListener("change", render);
    };
  }, []);

  return null;
}
