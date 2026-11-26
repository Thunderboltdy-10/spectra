"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { heightGuard, takesHeight } from "../embed/content-height";
import { readSpectraSandboxTheme } from "../embed/theme-tokens";
import { buildDraftDocument, DRAFT_MESSAGE } from "../widgets/draft-document";
import { draftCode, draftPage, rememberDraftHeight, useVisualDrafts, type VisualDraftView } from "../widgets/visual-drafts";
import { clampWidgetHeight, WIDGET_MESSAGE } from "../widgets/widget-document";
import { widgetFontCss } from "../widgets/widget-fonts";
import { useDocumentTheme } from "./use-document-theme";

/*
 * A visual or program appearing while Spectra writes it: what draws is drawn,
 * and the code that will move it runs past underneath.
 */

const TAIL_LINES = 6;

function CodeTail({ text, path, lines = TAIL_LINES }: { text: string; path: string; lines?: number }) {
  return (
    <div className="visual-draft-code" role="img" aria-label={`Writing ${path}`}>
      <pre>{text.replace(/\s+$/, "").split("\n").slice(-lines).join("\n")}</pre>
    </div>
  );
}

function DraftFrame({ draft, html, fill }: { draft: VisualDraftView; html: string; fill?: boolean }) {
  const theme = useDocumentTheme();
  const frame = useRef<HTMLIFrameElement>(null);
  const ready = useRef(false);
  const guard = useRef(heightGuard());
  const [height, setHeight] = useState(0);
  const [srcDoc] = useState(() =>
    buildDraftDocument({
      nonce: Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join(""),
      theme,
      kind: draft.kind,
      tokens: readSpectraSandboxTheme().themeTokens,
    }),
  );
  const latest = useRef(html);
  const post = useCallback((message: Record<string, unknown>) => frame.current?.contentWindow?.postMessage(message, "*"), []);

  useEffect(() => {
    latest.current = html;
    if (ready.current) post({ type: DRAFT_MESSAGE.html, html });
  }, [html, post]);
  useEffect(() => {
    if (ready.current) post({ type: WIDGET_MESSAGE.theme, theme });
  }, [post, theme]);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const data = event.data as { type?: unknown; height?: unknown } | null;
      if (data?.type === DRAFT_MESSAGE.ready) {
        ready.current = true;
        post({ type: DRAFT_MESSAGE.html, html: latest.current });
        void widgetFontCss().then((css) => css && post({ type: WIDGET_MESSAGE.fonts, css }));
      }
      if (data?.type === WIDGET_MESSAGE.size) {
        const next = clampWidgetHeight(data.height);
        if (!takesHeight(guard.current, next)) return;
        setHeight(next);
        rememberDraftHeight(draft.id, next);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [draft.id, post]);

  return (
    <div className={cn("visual-draft-frame", fill && "flex-1")} style={fill ? undefined : { height }}>
      <iframe
        ref={frame}
        title={draft.title ? `${draft.title}, being written` : "Being written"}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
        tabIndex={-1}
        style={{ height: fill ? "100%" : height, colorScheme: theme }}
        className="pointer-events-none block w-full border-0 bg-transparent"
      />
    </div>
  );
}

export function LiveVisualDraft({ draft, caption = true, fill }: { draft: VisualDraftView; caption?: boolean; fill?: boolean }) {
  const html = useMemo(() => draftPage(draft.files), [draft.files]);
  const code = html === null ? (draft.files[draft.path] ?? "") : draftCode(draft);
  return (
    <figure className={cn("visual-draft", fill && "h-full")} data-visual-draft={draft.id}>
      {html !== null ? <DraftFrame draft={draft} html={html} fill={fill} /> : null}
      {code && !draft.done ? <CodeTail text={code} path={draft.path} lines={html === null ? 14 : TAIL_LINES} /> : null}
      {caption && draft.title ? <figcaption>{draft.title}</figcaption> : null}
    </figure>
  );
}

/** What a run is drawing for this reply, until the finished visuals take its place. */
export function ReplyVisualDrafts({ runId }: { runId?: string }) {
  const drafts = useVisualDrafts().filter((draft) => draft.runId === runId && !draft.workId);
  if (!runId || !drafts.length) return null;
  return (
    <div className="mt-4 space-y-3">
      {drafts.map((draft) => (
        <LiveVisualDraft key={draft.id} draft={draft} />
      ))}
    </div>
  );
}
