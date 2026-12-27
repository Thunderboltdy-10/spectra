"use client";

import Image from "next/image";
import { useMemo, useState } from "react";
import type { Os } from "../outside/os";
import trayDarkOff from "./tray-dark-off.png";
import trayDark from "./tray-dark.png";
import trayLightOff from "./tray-light-off.png";
import trayLight from "./tray-light.png";

/* Spectra where a computer keeps what is always running: its prism, and the menu it opens (bridge/bridge-app). */

export function useTray() {
  const [open, setOpen] = useState(false);
  const [paused, setPaused] = useState(false);
  return useMemo(() => ({ open, setOpen, paused, setPaused }), [open, paused]);
}
type TrayState = ReturnType<typeof useTray>;

export function Tray({ os, tray }: { os: Os; tray: TrayState }) {
  const icon = os === "mac" ? (tray.paused ? trayLightOff : trayLight) : tray.paused ? trayDarkOff : trayDark;
  const words = `Spectra \u00b7 ${tray.paused ? "Paused" : "Connected"} \u00b7 1 folder`;
  return (
    <button type="button" className="dk-tray" data-open={tray.open || undefined} aria-label={words} title={words} aria-expanded={tray.open} onClick={() => tray.setOpen(!tray.open)}>
      <Image src={icon} alt="" width={18} height={18} unoptimized />
    </button>
  );
}

export function TrayMenu({ os, tray }: { os: Os; tray: TrayState }) {
  const away = () => tray.setOpen(false);
  return (
    <div className="dk-tray-menu" data-os={os} role="menu" aria-label="Spectra" onPointerLeave={away} onKeyDown={(event) => event.key === "Escape" && away()}>
      <span>you@school.example</span>
      <hr />
      <button type="button" role="menuitem" onClick={away}>Open Spectra</button>
      <button type="button" role="menuitem" onClick={away}>Reload Spectra</button>
      <button type="button" role="menuitem" onClick={() => { tray.setPaused(!tray.paused); away(); }}>{tray.paused ? "Resume syncing" : "Pause syncing"}</button>
      <button type="button" role="menuitem" onClick={away}>Show sync log</button>
      <button type="button" role="menuitem" onClick={away}>Check for updates</button>
      <hr />
      <button type="button" role="menuitem" onClick={away}>Disconnect this computer</button>
      <button type="button" role="menuitem" onClick={away}>Quit Spectra</button>
    </div>
  );
}
