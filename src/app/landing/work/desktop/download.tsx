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

export function Download({ os: only }: { os?: Os }) {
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
    <a className="dk-download" href={fileFor(os)} rel="noopener">
      {os === "mac" ? <Apple size={20} /> : <Windows size={18} />}
      <span>Download for {NAMES[os]}</span>
    </a>
  );
}
