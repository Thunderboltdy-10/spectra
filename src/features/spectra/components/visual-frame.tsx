"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { heightGuard, takesHeight } from "../embed/content-height";
import { draftHeight } from "../widgets/visual-drafts";
import { WIDGET_LIMITS, WIDGET_MESSAGE, WIDGET_SANDBOX, buildWidgetDocument, clampWidgetHeight } from "../widgets/widget-document";
import { WIDGET_STOPPED_NOTE, WIDGET_WATCHDOG } from "../widgets/widget-watchdog";
import { widgetFontCss } from "../widgets/widget-fonts";
import { useDocumentTheme } from "./use-document-theme";

/*
 * A visual Spectra drew (a thread's, a document's), running in its frame. The
 * frame is sandboxed with scripts only (an opaque origin: no cookies, storage
 * or app access) and its document carries a no-network CSP. The app tells it
 * the theme and gives it the app's typefaces; it tells the app its height.
 *
 * Its scripts run under a watchdog inside the frame, which stops a loop that
 * never yields and says so. If the frame stops answering anyway (it runs on
 * its own thread and is stuck in something the watchdog cannot see), the app
 * removes it after a few silent seconds and shows the same plain note.
 */
export function VisualFrame({ title, html, draftId }: { title: string; html: string; draftId?: string }) {
  const theme = useDocumentTheme();
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number>(() => (draftId ? draftHeight(draftId) : undefined) ?? WIDGET_LIMITS.defaultHeight);
  // running: answering; stopped: the watchdog stopped its scripts (the frame
  // shows the note); silent: it stopped answering, so the frame is removed.
  const [health, setHealth] = useState<"running" | "stopped" | "silent">("running");
  const growth = useRef(heightGuard());
  const lastHeard = useRef<number | null>(null);
  // The document is built once per visual; later theme changes are posted in,
  // so switching mode never reloads (and resets) it.
  const initialTheme = useRef(theme);
  const srcDoc = useMemo(() => buildWidgetDocument({ title, html, theme: initialTheme.current }), [title, html]);

  const postTheme = useCallback(() => {
    frame.current?.contentWindow?.postMessage({ type: WIDGET_MESSAGE.theme, theme }, "*");
  }, [theme]);

  useEffect(postTheme, [postTheme]);

  const onFrameLoad = () => {
    postTheme();
    void widgetFontCss().then((css) => {
      if (css) frame.current?.contentWindow?.postMessage({ type: WIDGET_MESSAGE.fonts, css }, "*");
    });
  };

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const data = event.data as { type?: unknown; height?: unknown } | null;
      if (data?.type === WIDGET_MESSAGE.size) {
        const next = clampWidgetHeight(data.height);
        if (takesHeight(growth.current, next)) setHeight(next);
      }
      if (data?.type === WIDGET_MESSAGE.alive) lastHeard.current = Date.now();
      if (data?.type === WIDGET_MESSAGE.stopped) setHealth((current) => (current === "running" ? "stopped" : current));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    if (health !== "running") return;
    const timer = window.setInterval(() => {
      // Only a frame that has answered before can fall silent.
      if (lastHeard.current !== null && Date.now() - lastHeard.current > WIDGET_WATCHDOG.silenceMs) setHealth("silent");
    }, WIDGET_WATCHDOG.heartbeatMs);
    return () => window.clearInterval(timer);
  }, [health]);

  if (health === "silent")
    return (
      <p role="status" data-spectra-widget-stopped className="my-2 rounded-control bg-[var(--bg-secondary)] px-3.5 py-3 text-caption text-[var(--text-secondary)]">
        {WIDGET_STOPPED_NOTE}
      </p>
    );
  return (
    <>
      <iframe
        ref={frame}
        title={title}
        sandbox={WIDGET_SANDBOX}
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
        onLoad={onFrameLoad}
        style={{ height, colorScheme: theme }}
        className="block w-full border-0 bg-transparent"
      />
      {health === "stopped" ? (
        <p role="status" className="sr-only">
          {WIDGET_STOPPED_NOTE}
        </p>
      ) : null}
    </>
  );
}
