"use client";

import { useState } from "react";
import { bridgeDownloadUrl } from "@/features/spectra/bridge/client";
import type { Os } from "../outside/os";
import { Glyph } from "./glyphs";
import { Apple, Windows } from "./marks";
import { useWhich } from "./which";

/* Getting Spectra for desktop: the file for one computer, from a real button. */

const PLATFORM = { mac: "macos", windows: "windows" } as const;
export const NAMES: Record<Os, string> = { mac: "Mac", windows: "Windows" };
export const fileFor = (os: Os) => bridgeDownloadUrl(PLATFORM[os])!;

export const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Takes the page down to where Spectra is downloaded. It sets off, and comes
 * in from just above it: what is between them is not drawn for passing by.
 * `ready` has the place put in, if it is not yet.
 */
export async function toDownload(ready: () => void) {
  ready();
  for (let tries = 0; !document.getElementById("dk-yours") && tries < 40; tries += 1) await new Promise((done) => setTimeout(done, 50));
  const place = () => (document.getElementById("download")?.getBoundingClientRect().top ?? 0) + window.scrollY - 40;
  const go = (top: number) => window.scrollTo({ top, behavior: "instant" });
  if (reduced()) return go(place());
  let own = true;
  const stop = () => (own = false);
  for (const kind of ["wheel", "touchstart", "keydown"]) window.addEventListener(kind, stop, { once: true, passive: true });
  const from = window.scrollY;
  const start = performance.now();
  const step = (now: number) => {
    if (!own) return;
    const past = now - start;
    const to = place();
    const off = Math.min(420, Math.max(0, to - from) / 2);
    if (past < 260) go(from + off * (past / 260) ** 2);
    else go(to - off * (1 - Math.min(1, (past - 260) / 760)) ** 3);
    // What is near it is drawn as it comes in and may move it a little.
    if (past < 2200) requestAnimationFrame(step);
    else for (const kind of ["wheel", "touchstart", "keydown"]) window.removeEventListener(kind, stop);
  };
  requestAnimationFrame(step);
}

export function DownloadNow() {
  const { ready } = useWhich();
  return (
    <button type="button" className="dk-download" onPointerEnter={ready} onFocus={ready} onClick={() => void toDownload(ready)}>
      <Glyph of="down" size={21} />
      <span>Download now</span>
    </button>
  );
}

export function Download({ os: only, second, onGet }: { os?: Os; /** The one for the other computer. */ second?: boolean; onGet?: () => void }) {
  const { os: theirs, away } = useWhich();
  const os = only ?? theirs;
  const [copied, setCopied] = useState(false);
  if (away) {
    // A phone cannot take it; the page can be opened on the computer instead.
    const copy = () => void navigator.clipboard?.writeText(window.location.href.split("#")[0]!).then(() => setCopied(true), () => setCopied(false));
    return (
      <button type="button" className="dk-download" onClick={copy}>
        <Glyph of="screen" size={21} />
        <span role="status">{copied ? "Copied. Open it on your computer" : "Copy the link for my computer"}</span>
      </button>
    );
  }
  return (
    <a className="dk-download" data-second={second || undefined} href={fileFor(os)} rel="noopener" onClick={onGet}>
      {os === "mac" ? <Apple size={20} /> : <Windows size={18} />}
      <span>Download for {NAMES[os]}</span>
    </a>
  );
}
