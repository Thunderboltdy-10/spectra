import { loadCodeRuntimeAssets } from "../code/runtime-assets-client";
import { buildCodePreview } from "../code/build-on-device";
import { codeParameterSnapshot, normalizeCodeContent, type CodeContent } from "../code/model";
import { buildSpectraSandboxDocument, isSpectraSandboxFrameMessage, isBenignRuntimeError, SPECTRA_EMBED_BUDGETS } from "../embed/sandbox-protocol";
import { SPECTRA_EMBED_THEME_TOKENS } from "../embed/theme-tokens";
import { plainFigure } from "../widgets/figure";
import { WIDGET_MESSAGE, WIDGET_SANDBOX, buildWidgetDocument } from "../widgets/widget-document";
import { widgetFontCss } from "../widgets/widget-fonts";
import { makeLight } from "./paper-light";

/*
 * What runs, as one still drawing for paper: a visual, or the page a code
 * artifact makes. It runs in the same sandbox as on screen, and once it has
 * drawn itself the frame hands over the page it shows (embed/page-picture.ts).
 */

export type Still = {
  svg: string;
  width: number;
  height: number;
  /** Drawn from shapes alone, so any program that reads SVG draws it: true for a visual made of one drawing. */
  plain: boolean;
};

/** As wide as the page a document's visuals are drawn for. */
export const STILL_WIDTH = 720;
/** A page that hasn't said it is ready by now is taken to be stuck. */
const START_MS = 15_000;
/** How long a page is left alone after its last change of size: a graph grows into place. */
const REST_MS = 900;
const MOST_MS = 25_000;

export const stillSource = (still: Still) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(still.svg)}`;

type Talk = {
  /** What a message from the frame says. */
  hear: (data: unknown) => { ready?: true; height?: number; still?: Still; failed?: string } | null;
  /** Asks the frame for its picture. */
  ask: (frame: Window) => void;
  loaded?: (frame: Window) => void;
};

/** Runs a page in a frame nobody sees, waits until it rests, and takes its picture. */
function pictureOfPage(srcDoc: string, sandbox: string, width: number, talk: Talk): Promise<Still> {
  return new Promise<Still>((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", sandbox);
    frame.setAttribute("aria-hidden", "true");
    frame.referrerPolicy = "no-referrer";
    frame.tabIndex = -1;
    // Inside the window and under the app: a frame outside the window is not drawn by the browser at all.
    frame.style.cssText = `position:fixed;top:calc(100vh - 1px);left:calc(100vw - 1px);z-index:-1;width:${width}px;height:480px;border:0;opacity:0.01;pointer-events:none;color-scheme:light`;
    let rest = 0;
    let asked = false;
    const done = (finish: () => void) => {
      window.clearTimeout(rest);
      window.clearTimeout(late);
      window.removeEventListener("message", receive);
      frame.remove();
      finish();
    };
    const ask = () => {
      asked = true;
      if (frame.contentWindow) talk.ask(frame.contentWindow);
    };
    const wait = () => {
      if (asked) return;
      window.clearTimeout(rest);
      rest = window.setTimeout(ask, REST_MS);
    };
    let ready = false;
    let late = window.setTimeout(() => done(() => reject(new Error("It didn't start in time."))), START_MS);
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      const said = talk.hear(event.data);
      if (!said) return;
      if (said.failed) return done(() => reject(new Error(said.failed)));
      // Before it was asked, it isn't an answer.
      if (said.still) return asked ? done(() => resolve(said.still!)) : undefined;
      if (said.height) frame.style.height = `${Math.min(8_000, Math.max(48, Math.ceil(said.height)))}px`;
      if ((said.ready || said.height) && !ready) {
        ready = true;
        window.clearTimeout(late);
        late = window.setTimeout(() => done(() => reject(new Error("It never stood still for its picture."))), MOST_MS);
        // Something that moves for ever is taken as it stands.
        window.setTimeout(() => !asked && ask(), MOST_MS / 2);
      }
      wait();
    };
    window.addEventListener("message", receive);
    frame.addEventListener("load", () => frame.contentWindow && talk.loaded?.(frame.contentWindow));
    frame.srcdoc = srcDoc;
    document.body.append(frame);
  });
}

const sized = (value: unknown) => (typeof value === "number" && value > 0 ? value : 0);

/**
 * What a frame hands over as its picture. The page's own code can send
 * anything in its place, so only a drawing of a size the frame itself could
 * have (embed/page-picture.ts) is one.
 */
export function stillFrom(value: unknown): { still: Still } | { failed: string } {
  const { data, width, height } = (value ?? {}) as { data?: unknown; width?: unknown; height?: unknown };
  const within = (size: unknown, most: number) => typeof size === "number" && size >= 1 && size <= most;
  if (typeof data !== "string" || !data.startsWith("<svg ") || data.length > SPECTRA_EMBED_BUDGETS.maxExportBytes || !within(width, 2_400) || !within(height, 8_000))
    return { failed: "Its picture couldn't be taken." };
  return { still: { svg: data, width: width as number, height: height as number, plain: false } };
}

/** A visual drawn into a document or a thread. */
export async function stillOfVisual(html: string, title: string, width = STILL_WIDTH): Promise<Still> {
  try {
    return { ...plainFigure(html), plain: true };
  } catch {
    // More than one drawing: it has to run to be seen.
  }
  const fonts = await widgetFontCss().catch(() => "");
  return pictureOfPage(buildWidgetDocument({ title, html, theme: "light" }), WIDGET_SANDBOX, width, {
    hear(value) {
      const data = value as { type?: unknown; height?: unknown; still?: unknown } | null;
      if (data?.type === WIDGET_MESSAGE.size) return { ready: true, height: sized(data.height) };
      if (data?.type === WIDGET_MESSAGE.stopped) return { failed: "It was stopped, as it never finished." };
      if (data?.type !== WIDGET_MESSAGE.picture) return null;
      return stillFrom(data.still);
    },
    ask: (frame) => frame.postMessage({ type: WIDGET_MESSAGE.picture, ask: true }, "*"),
    loaded: (frame) => fonts && frame.postMessage({ type: WIDGET_MESSAGE.fonts, css: fonts }, "*"),
  });
}

function lightTheme() {
  const probe = document.createElement("div");
  makeLight(probe);
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const themeTokens = Object.fromEntries(SPECTRA_EMBED_THEME_TOKENS.map((name) => [name, style.getPropertyValue(name).trim()]).filter(([, value]) => value));
  probe.remove();
  return { theme: "light" as const, reducedMotion: true, themeTokens };
}

/** Whether a code artifact makes a page that can be pictured. Python and plain files don't. */
export const makesPage = (content: CodeContent) => !content.project && (content.runtime === "browser" || content.runtime === "react") && content.visualisation.enabled !== false;

/** The page a code artifact makes, built and run as on screen. */
export async function stillOfCode(artifactId: string, value: unknown, title: string, options: { width?: number; resources?: Record<string, unknown> } = {}): Promise<Still> {
  const content = normalizeCodeContent(value);
  const [files, loaded] = await Promise.all([buildCodePreview(content), loadCodeRuntimeAssets(artifactId, content.assets ?? [])]);
  const channel = `spectra-still-${crypto.randomUUID()}`;
  const theme = lightTheme();
  const page = buildSpectraSandboxDocument({ files, assets: loaded.assets, channel, title, networkAllowlist: [], initialTheme: theme });
  if (!page.srcDoc) throw new Error(page.diagnostics[0] ?? "This page can't be drawn safely.");
  const parameters = codeParameterSnapshot(content);
  const host = (more: object) => ({ type: "spectra:host", channel, ...theme, resources: options.resources ?? {}, parameters, ...more });
  return pictureOfPage(page.srcDoc, "allow-scripts", options.width ?? 960, {
    hear(data) {
      if (!isSpectraSandboxFrameMessage(data) || data.channel !== channel) return null;
      if (data.type === "spectra:ready") return { ready: true };
      if (data.type === "spectra:resize") return { height: data.height };
      if (data.type === "spectra:error") return isBenignRuntimeError(data.message) ? null : { failed: data.message };
      if (data.type === "spectra:limit") return { failed: data.message };
      if (data.type !== "spectra:export") return null;
      return data.error ? { failed: data.error } : stillFrom(data);
    },
    ask: (frame) => frame.postMessage(host({ exportRequest: { id: crypto.randomUUID(), format: "svg", whole: true } }), "*"),
    loaded: (frame) => frame.postMessage(host({}), "*"),
  });
}
