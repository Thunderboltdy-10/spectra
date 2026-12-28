"use client";

import { useEffect, useLayoutEffect, useRef, type FormEvent, type ReactNode } from "react";
import { SpectraMark } from "@/components/spectra-mark";
import { RuntimeLogo } from "@/features/spectra/ai/runtime-logo";
import { Glyph, type GlyphName } from "./glyphs";
import type { Line } from "./talk";

/*
 * ChatGPT and Claude as they are in a browser: their rail, their conversation
 * and the box you write in, and what they open beside a conversation.
 */

export type AppId = "chatgpt" | "claude";
export const APPS = {
  chatgpt: { name: "ChatGPT", host: "chatgpt.com", logo: "codex" },
  claude: { name: "Claude", host: "claude.ai", logo: "claude" },
} as const;
export const AppMark = ({ app, size }: { app: AppId; size: number }) => <RuntimeLogo provider={APPS[app].logo} size={size} />;

/** What each has in its rail when it is folded: under its mark, and at its foot. */
const RAIL: Record<AppId, { top: GlyphName[]; foot: GlyphName[] }> = {
  chatgpt: { top: ["write", "search", "library"], foot: [] },
  claude: { top: ["plus"], foot: ["projects", "shelf", "explore", "search"] },
};

export function Chat({
  app,
  title,
  lines,
  draft,
  onDraft,
  onSend,
  onTake,
  beside,
  open = false,
  onShut,
  bare,
  alone = false,
}: {
  app: AppId;
  /** Only the conversation, without the rail. */
  bare?: "sheet";
  /** The chat is away, and what is beside it has the whole window. */
  alone?: boolean;
  /** What Claude calls the conversation. */
  title: string;
  lines: Line[];
  draft: string;
  onDraft: (text: string) => void;
  onSend: (text: string) => void;
  /** Someone is about to write in the box. */
  onTake?: () => void;
  /** What is open beside the conversation. */
  beside?: ReactNode;
  open?: boolean;
  onShut?: () => void;
}) {
  const logRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [lines]);
  // What is drawn in it grows after it is put there.
  useEffect(() => {
    const log = logRef.current;
    const inner = log?.firstElementChild;
    if (!log || !inner) return;
    let tall = inner.scrollHeight;
    const grown = new ResizeObserver(() => {
      const now = inner.scrollHeight;
      if (now > tall && log.scrollHeight - log.scrollTop - log.clientHeight < now - tall + 80) log.scrollTop = log.scrollHeight;
      tall = now;
    });
    grown.observe(inner);
    return () => grown.disconnect();
  }, []);
  const send = (event?: FormEvent) => {
    event?.preventDefault();
    if (draft.trim()) onSend(draft.trim());
  };
  const gpt = app === "chatgpt";
  return (
    <div className="ca-app" data-app={app} data-bare={bare} data-open={open || undefined} data-alone={alone || undefined}>
      {bare ? null : (
        <div className="ca-rail" aria-hidden>
          {gpt ? <AppMark app={app} size={22} /> : <Glyph name="panel" />}
          <span />
          {RAIL[app].top.map((name) => <Glyph key={name} name={name} />)}
          <em />
          {RAIL[app].foot.map((name) => <Glyph key={name} name={name} />)}
          <i>Y</i>
        </div>
      )}
      <div className="ca-talk" data-empty={lines.length === 0 || undefined} inert={alone}>
        <header className="ca-head" aria-hidden>
          <span className="ca-head-menu"><Glyph name="menu" /></span>
          <b>{gpt ? "ChatGPT" : title}<Glyph name="down" size={14} /></b>
          <span className="ca-head-share">{gpt ? <Glyph name="share" size={18} /> : null}Share</span>
          {gpt ? <Glyph name="more" /> : null}
        </header>
        <div ref={logRef} className="ca-log" role="log" aria-label={`A conversation in ${APPS[app].name}`} tabIndex={-1}>
          <div>
            {lines.map((line, index) => <Said key={line.id} line={line} app={app} last={index === lines.length - 1} />)}
          </div>
        </div>
        <p className="ca-greeting" aria-hidden>{gpt ? "Where should we begin?" : <><AppMark app="claude" size={30} />Good evening</>}</p>
        <form className="ca-box" onSubmit={send}>
          <textarea
            rows={1}
            value={draft}
            placeholder={gpt ? "Ask ChatGPT" : lines.length ? "Reply to Claude" : "How can I help you today?"}
            aria-label={`Message ${APPS[app].name}`}
            onFocus={onTake}
            onChange={(event) => onDraft(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && send(event)}
          />
          <span className="ca-box-plus" aria-hidden><Glyph name="plus" /></span>
          {gpt ? <span className="ca-box-mic" aria-hidden><Glyph name="mic" /></span> : null}
          <button type="submit" className="ca-send" data-ready={draft.trim() ? "" : undefined} aria-label="Send">
            <Glyph name={!draft.trim() && (!gpt || !lines.length) ? "voice" : "send"} size={gpt ? 19 : 18} weight={1.7} />
          </button>
        </form>
        <p className="ca-small" aria-hidden>
          {gpt ? "ChatGPT can make mistakes. Check important info." : <><span>Claude is AI and can make mistakes.</span><b>Sonnet 5.6</b></>}
        </p>
      </div>
      {beside === undefined ? null : (
        <aside className="ca-beside" aria-label={alone ? "Spectra" : `Spectra, open in ${APPS[app].name}`} inert={!open}>
          <div>
            <header inert={alone}>
              <button type="button" aria-label="Close Spectra here" onClick={onShut}><Glyph name="close" size={18} /></button>
              <b>Spectra</b>
            </header>
            <div className="ca-beside-room">{beside}</div>
          </div>
        </aside>
      )}
    </div>
  );
}

function Said({ line, app, last }: { line: Line; app: AppId; last: boolean }) {
  if (line.who === "you")
    return (
      <p className="ca-you">
        <span>{line.text}</span>
      </p>
    );
  if (line.who === "wait") return <p className="ca-wait" role="status" aria-label="Thinking">{app === "claude" ? <AppMark app="claude" size={24} /> : <i />}</p>;
  if (line.who === "app")
    return (
      <div className="ca-of">
        <p><SpectraMark size={18} />Spectra</p>
        <div>{line.node}</div>
      </div>
    );
  return (
    <div className="ca-it">
      <p>{line.text}</p>
      {line.done && last ? (
        <span className="ca-after" aria-hidden>
          {(["copy", "good", "bad", app === "claude" ? "again" : "share"] as const).map((name) => <Glyph key={name} name={name} size={18} />)}
        </span>
      ) : null}
      {line.done && last && app === "claude" ? <span className="ca-spark" aria-hidden><AppMark app="claude" size={26} /></span> : null}
    </div>
  );
}
