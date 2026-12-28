"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { IconButton } from "@/components/ui/icon-button";
import type { Place, PlaceView } from "./place";

const TerminalScreen = dynamic(() => import("./terminal-screen"), { ssr: false });

const KEPT = "spectra:code:terminal";
const LEAST = 120;
const USUAL = 280;

/** The drawer's upper edge: drag it, use the arrows, or press it twice to put it back. */
function Edge({ frame }: { frame: RefObject<HTMLElement | null> }) {
  const [height, setHeight] = useState(USUAL);
  const now = useRef(USUAL);
  const most = () => Math.max(LEAST, (frame.current?.clientHeight ?? 800) - 160);
  const apply = (to: number) => {
    now.current = to;
    frame.current?.style.setProperty("--code-terminal-height", `${to}px`);
  };
  useLayoutEffect(() => {
    let saved = NaN;
    try {
      saved = Number(localStorage.getItem(KEPT) ?? NaN);
    } catch {}
    if (saved >= LEAST) {
      apply(saved);
      setHeight(saved);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const keep = (to: number) => {
    const next = Math.round(Math.min(most(), Math.max(LEAST, to)));
    apply(next);
    setHeight(next);
    try {
      localStorage.setItem(KEPT, String(next));
    } catch {}
  };
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize the terminal"
      aria-valuemin={LEAST}
      aria-valuenow={height}
      tabIndex={0}
      className="code-terminal-edge"
      onDoubleClick={() => keep(USUAL)}
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        keep(now.current + (event.key === "ArrowUp" ? 16 : -16));
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const handle = event.currentTarget;
        handle.setPointerCapture(event.pointerId);
        const from = { y: event.clientY, height: now.current };
        const move = (next: PointerEvent) => apply(Math.min(most(), Math.max(LEAST, from.height + from.y - next.clientY)));
        const end = () => {
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", end);
          handle.removeEventListener("pointercancel", end);
          keep(now.current);
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", end);
        handle.addEventListener("pointercancel", end);
      }}
    />
  );
}

/** The person's own command lines in this folder. They stay open while they are elsewhere in Spectra. */
export function TerminalDrawer({ place, view, frame }: { place: Place; view: PlaceView; frame: RefObject<HTMLElement | null> }) {
  const [asking, setAsking] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const open = useCallback(async () => {
    setAsking(true);
    setTrouble(null);
    try {
      if (!(await place.openTerminal(100, 24)) && !place.now().terminals.length) place.setDrawer(false);
    } catch (error) {
      setTrouble(error instanceof Error ? error.message : "The terminal couldn’t open.");
    }
    setAsking(false);
  }, [place]);
  const began = useRef(false);
  useEffect(() => {
    if (began.current) return;
    began.current = true;
    place.readTerminals().then((there) => (there ? undefined : open()), (error: unknown) => setTrouble(error instanceof Error ? error.message : "The terminal couldn’t open."));
  }, [place, open]);

  const names = view.terminals.map((terminal, index) => {
    const before = view.terminals.slice(0, index).filter((other) => other.name === terminal.name).length;
    return before ? `${terminal.name} ${before + 1}` : terminal.name;
  });
  return (
    <section className="code-terminal" aria-label="Terminal">
      <Edge frame={frame} />
      <div className="code-tabs">
        <div role="tablist" aria-label="Terminals">
          {view.terminals.map((terminal, index) => (
            <div key={terminal.id} className="code-tab" data-on={terminal.id === view.terminal || undefined}>
              <button type="button" role="tab" aria-selected={terminal.id === view.terminal} onClick={() => place.pick(terminal.id)}>{names[index]}</button>
              <IconButton icon="close" size="compact" label={`End ${names[index]}`} onClick={() => place.closeTerminal(terminal.id)} />
            </div>
          ))}
        </div>
        <IconButton icon="add" size="compact" label="New terminal" disabled={asking} onClick={() => void open()} />
        <span className="flex-1" />
        <IconButton icon="collapse" size="compact" label="Hide the terminal" onClick={() => place.setDrawer(false)} />
      </div>
      {trouble ? <p className="code-terminal-note" role="status">{trouble}</p>
        : view.terminal ? <TerminalScreen key={view.terminal} id={view.terminal} onEnded={() => place.closeTerminal(view.terminal!, true)} />
        : asking ? <p className="code-terminal-note" role="status">The first time in a project, Spectra for desktop asks you on this computer.</p> : null}
    </section>
  );
}
