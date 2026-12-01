"use client";

import DOMPurify, { type Config, type DOMPurify as Purifier } from "dompurify";
import { useMutation } from "convex/react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { api } from "../../../../convex/_generated/api";
import { readConvexError } from "../../../../shared/convex-error.mjs";
import { createKeptWork } from "../bridge/device-works";
import { FileViewer } from "../files/file-viewer";
import { widgetArtifactArgs } from "../widgets/widget-artifact";
import { downloadDocumentBlob } from "./artifact-studio-file-utils";

/*
 * Replies that show (07): a reply can sketch while it talks. A fenced `svg`
 * block is a figure drawn in the reading column as it streams, one finished
 * element at a time; `pills`, `cards`, `steps` and `key` lay ideas out so they
 * read at a glance. They are Markdown the thread already parses, so they copy
 * as plain text. Only replies draw them: elsewhere they stay code.
 */

export const REPLY_BLOCK_LANGUAGES: ReadonlySet<string> = new Set(["svg", "pills", "cards", "steps", "key"]);

/** Past this a figure is not drawn: the AI is told to stay under about 8,000 characters. */
const MAX_FIGURE_CHARS = 40_000;

// ---------------------------------------------------------------- the sanitiser

let purifier: Purifier | null = null;

/** Shapes, paths, text, groups, gradients, markers and gentle motion; nothing that runs, links or loads. */
function figurePurifier(): Purifier {
  if (purifier) return purifier;
  const instance = DOMPurify(window);
  instance.addHook("uponSanitizeAttribute", (_node, data) => {
    const value = data.attrValue ?? "";
    // Paint and filters may point inside the figure (url(#id)), never outside it.
    if (/url\(\s*['"]?\s*(?!#)/i.test(value) || /(?:java|vb)script:|data:/i.test(value)) data.keepAttr = false;
    if (/^(?:xlink:)?href$/i.test(data.attrName) && !value.trim().startsWith("#")) data.keepAttr = false;
  });
  instance.addHook("afterSanitizeAttributes", (node) => {
    // An animation may move or fade a shape; it may not rewrite where something points.
    if (/^animate|^set$/i.test(node.nodeName) && /href|^on|style/i.test(node.getAttribute("attributeName") ?? "")) node.removeAttribute("attributeName");
  });
  purifier = instance;
  return instance;
}

const FIGURE_CONFIG = {
  USE_PROFILES: { svg: true, svgFilters: true },
  ADD_TAGS: ["animate", "animateTransform", "animateMotion"],
  ADD_ATTR: ["attributeName", "attributeType", "dur", "repeatCount", "values", "from", "to", "by", "begin", "keyTimes", "keySplines", "calcMode", "additive", "accumulate", "rotate", "path"],
  FORBID_TAGS: ["foreignObject", "a", "image", "use", "script", "style", "iframe", "feImage", "set"],
  RETURN_DOM_FRAGMENT: true,
} satisfies Config;

const FENCE = /^\s*(```|~~~)/;

/**
 * A figure written straight into the words, without its ```svg fence, is
 * still a figure: it is fenced here so it draws like any other, also while it
 * streams (an unclosed figure stays an open fence). Code blocks are left alone.
 */
export function fenceBareFigures(content: string) {
  if (!/<svg[\s>]/i.test(content)) return content;
  const lines = content.split("\n");
  const out: string[] = [];
  let fence: string | null = null;
  let figure = false;
  for (const line of lines) {
    if (figure) {
      out.push(line);
      if (/<\/svg\s*>/i.test(line)) {
        out.push("```");
        figure = false;
      }
      continue;
    }
    const marker = FENCE.exec(line)?.[1];
    if (marker) fence = fence === null ? marker : fence === marker ? null : fence;
    if (fence === null && !marker && /^\s*<svg[\s>]/i.test(line)) {
      out.push("```svg", line);
      if (/<\/svg\s*>/i.test(line)) out.push("```");
      else figure = true;
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

/** The part of a streaming figure that is whole: up to the end of its last finished element. */
export function finishedPart(code: string, complete: boolean) {
  if (complete) return code;
  let end = code.lastIndexOf("/>") + 2;
  for (const match of code.matchAll(/<\/[a-zA-Z][\w:-]*\s*>/g)) end = Math.max(end, (match.index ?? 0) + match[0].length);
  return end > 1 ? code.slice(0, end) : "";
}

/** The figure's `<svg>` element made safe, or null when there is nothing to draw yet. */
export function cleanFigure(code: string): SVGSVGElement | null {
  if (!code.trim() || code.length > MAX_FIGURE_CHARS || typeof window === "undefined") return null;
  const fragment = figurePurifier().sanitize(code, FIGURE_CONFIG) as unknown as DocumentFragment;
  const svg = fragment.querySelector("svg");
  if (!svg) return null;
  // It scales to the column: a viewBox, never a fixed size.
  const width = Number.parseFloat(svg.getAttribute("width") ?? "");
  const height = Number.parseFloat(svg.getAttribute("height") ?? "");
  if (!svg.getAttribute("viewBox") && width > 0 && height > 0) svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  return svg;
}

// ---------------------------------------------------------------- drawing as it streams

const OURS = new Set(["data-new", "pathLength"]);
const DRAWN = /^(path|line|polyline|polygon|circle|ellipse|rect)$/i;

function markNew(element: Element, animate: boolean) {
  if (!animate) return;
  for (const node of [element, ...Array.from(element.querySelectorAll("*"))]) {
    if (node.closest("defs") || /^(title|desc|stop|animate|animateTransform|animateMotion)$/i.test(node.nodeName)) continue;
    node.setAttribute("data-new", "");
    // A line draws itself; a dashed one keeps its dashes and only fades in.
    if (DRAWN.test(node.nodeName) && !node.hasAttribute("stroke-dasharray") && !node.hasAttribute("pathLength")) node.setAttribute("pathLength", "1");
  }
}

function syncAttributes(target: Element, source: Element) {
  for (const { name } of Array.from(target.attributes)) if (!OURS.has(name) && !source.hasAttribute(name)) target.removeAttribute(name);
  for (const { name, value } of Array.from(source.attributes)) if (target.getAttribute(name) !== value) target.setAttribute(name, value);
}

/** Brings what is drawn up to the new markup, touching only what changed, so a shape mid-draw keeps drawing. */
function sync(target: Element, source: Element, animate: boolean) {
  const next = Array.from(source.childNodes);
  next.forEach((child, index) => {
    const have = target.childNodes[index];
    if (have && have.nodeName === child.nodeName) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        syncAttributes(have as Element, child as Element);
        sync(have as Element, child as Element, animate);
      } else if (have.textContent !== child.textContent) have.textContent = child.textContent;
      return;
    }
    const fresh = document.importNode(child, true);
    if (fresh.nodeType === Node.ELEMENT_NODE) markNew(fresh as Element, animate);
    if (have) target.replaceChild(fresh, have);
    else target.appendChild(fresh);
  });
  while (target.childNodes.length > next.length) target.lastChild?.remove();
}

function figureTitle(svg: SVGSVGElement | null) {
  return svg?.querySelector("title")?.textContent?.trim() || svg?.getAttribute("aria-label")?.trim() || "Figure";
}

/** The figure on its own, with the reply's colours written in, for viewing, saving and keeping. */
function standalone(host: HTMLElement, svg: SVGSVGElement) {
  const style = getComputedStyle(host);
  const copy = svg.cloneNode(true) as SVGSVGElement;
  for (const node of [copy, ...Array.from(copy.querySelectorAll("*"))]) {
    node.removeAttribute("data-new");
    if (node.getAttribute("pathLength") === "1") node.removeAttribute("pathLength");
  }
  const box = (copy.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  const [width, height] = box.length === 4 && box[2] > 0 && box[3] > 0 ? [box[2], box[3]] : [800, 500];
  const scale = Math.max(1, 1200 / width);
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(Math.round(width * scale)));
  copy.setAttribute("height", String(Math.round(height * scale)));
  copy.setAttribute("font-family", style.fontFamily);
  copy.setAttribute("color", style.getPropertyValue("--ink").trim() || style.color);
  copy.style.background = style.getPropertyValue("--paper").trim();
  const markup = new XMLSerializer()
    .serializeToString(copy)
    .replace(/var\(\s*(--[\w-]+)\s*(?:,([^)]*))?\)/g, (_all, name: string, fallback?: string) => style.getPropertyValue(name).trim() || fallback?.trim() || "currentColor");
  return { markup, width: Math.round(width * scale), height: Math.round(height * scale) };
}

async function pngOf(markup: string, width: number, height: number, background: string) {
  const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width * 2;
    canvas.height = height * 2;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas");
    context.fillStyle = background || "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No image"))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

const fileName = (title: string) => (title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "Figure").slice(0, 60);

function KeepFigure({ title, markup }: { title: string; markup: string }) {
  const create = useMutation(api.spectraArtifacts.create);
  const [state, setState] = useState<"idle" | "saving" | "saved" | { failed: string }>("idle");
  const keep = async () => {
    setState("saving");
    try {
      const args = widgetArtifactArgs({ title, html: `<div style="display:grid;place-items:center;min-height:100vh;margin:0">${markup}</div>` });
      await createKeptWork(args, (home) => create({ ...args, ...home }));
      setState("saved");
    } catch (error) {
      setState({ failed: readConvexError(error).message || "This figure wasn't added. Try again." });
    }
  };
  return (
    <>
      {typeof state === "object" ? (
        <span role="alert" className="mr-auto self-center text-micro text-[var(--text-secondary)]">
          {state.failed}
        </span>
      ) : null}
      <Button variant="secondary" disabled={state === "saving" || state === "saved"} onClick={() => void keep()}>
        <Icon name={state === "saved" ? "check" : "library"} size={14} animate={state === "saving"} />
        {state === "saved" ? "In your Library" : "Add to Library"}
      </Button>
    </>
  );
}

function SvgFigure({ code, complete }: { code: string; complete: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  // Only a figure that arrives while the reply is being written draws itself in.
  const live = useRef(!complete);
  const [open, setOpen] = useState<{ url: string; title: string; markup: string; width: number; height: number; paper: string } | null>(null);
  const svg = useMemo(() => cleanFigure(finishedPart(code, complete)), [code, complete]);

  useLayoutEffect(() => {
    const node = host.current;
    if (!node) return;
    if (!svg) {
      node.replaceChildren();
      return;
    }
    const current = node.querySelector(":scope > svg");
    if (!current) {
      const fresh = document.importNode(svg, true);
      for (const child of Array.from(fresh.children)) markNew(child, live.current);
      node.replaceChildren(fresh);
      return;
    }
    syncAttributes(current, svg);
    sync(current, svg, live.current);
  }, [svg]);

  useEffect(() => {
    if (!open) return;
    return () => URL.revokeObjectURL(open.url);
  }, [open]);

  if (code.length > MAX_FIGURE_CHARS) return <pre><code className="language-svg">{code}</code></pre>;
  const title = figureTitle(svg);
  const show = () => {
    const drawn = host.current?.querySelector<SVGSVGElement>(":scope > svg");
    if (!host.current || !drawn) return;
    const made = standalone(host.current, drawn);
    setOpen({
      ...made,
      title,
      url: URL.createObjectURL(new Blob([made.markup], { type: "image/svg+xml" })),
      paper: getComputedStyle(host.current).getPropertyValue("--paper").trim(),
    });
  };
  return (
    <figure className="reply-figure" data-drawing={!complete || undefined}>
      <div ref={host} className="reply-figure-canvas" role="img" aria-label={title} />
      {complete && svg ? (
        <button type="button" className="reply-figure-open" onClick={show} aria-label={`Open ${title} full size`}>
          <Icon name="expand" size={14} />
        </button>
      ) : null}
      <FileViewer
        file={open ? { key: open.url, filename: open.title, kind: "image", url: open.url } : null}
        onClose={() => setOpen(null)}
        actions={
          open ? (
            <>
              <KeepFigure title={open.title} markup={open.markup} />
              <Button
                variant="secondary"
                onClick={() => void pngOf(open.markup, open.width, open.height, open.paper).then((blob) => downloadDocumentBlob(`${fileName(open.title)}.png`, blob))}
              >
                <Icon name="download" size={14} />
                Save as image
              </Button>
            </>
          ) : null
        }
      />
    </figure>
  );
}

// ---------------------------------------------------------------- ideas at a glance

const lines = (code: string) =>
  code
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);

/** "Label: what it means" → both halves; a line without a colon is all label. */
function labelled(line: string) {
  const at = line.search(/:\s/);
  return at > 0 && at < 60 ? { label: line.slice(0, at).replace(/\*\*/g, "").trim(), detail: line.slice(at + 1).trim() } : { label: line.replace(/\*\*/g, ""), detail: "" };
}

function Pills({ code, renderText }: { code: string; renderText: (text: string) => ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState<number | null>(null);
  const pills = lines(code).map(labelled);
  const chosen = open === null ? null : pills[open];
  return (
    <div className="reply-pills">
      <div className="reply-pills-row">
        {pills.map((pill, index) => (
          <button
            key={index}
            type="button"
            className="reply-pill"
            data-hue={index % 6}
            aria-expanded={open === index}
            aria-controls={`${id}-detail`}
            disabled={!pill.detail}
            onClick={() => setOpen((current) => (current === index ? null : index))}
          >
            {pill.label}
          </button>
        ))}
      </div>
      <div id={`${id}-detail`} className="reply-pills-detail" data-open={chosen?.detail ? "" : undefined} data-hue={open === null ? undefined : open % 6}>
        <div>{chosen?.detail ? <div key={open}>{renderText(chosen.detail)}</div> : null}</div>
      </div>
    </div>
  );
}

function Cards({ code, renderText }: { code: string; renderText: (text: string) => ReactNode }) {
  const cards = code
    .split(/\n\s*(?:---+\s*)?\n|\n---+\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [first, ...rest] = part.split("\n");
      return { title: first.replace(/^#+\s*|\*\*/g, "").trim(), body: rest.join("\n").trim() };
    });
  return (
    <div className="reply-cards" data-count={Math.min(cards.length, 4)}>
      {cards.map((card, index) => (
        <section key={index} className="reply-card" data-hue={index % 6}>
          <h4>{card.title}</h4>
          {card.body ? renderText(card.body) : null}
        </section>
      ))}
    </div>
  );
}

function Steps({ code, renderText }: { code: string; renderText: (text: string) => ReactNode }) {
  return (
    <ol className="reply-steps">
      {lines(code).map((line, index) => {
        const step = labelled(line);
        return (
          <li key={index}>
            <span className="reply-step-dot" aria-hidden>
              {index + 1}
            </span>
            <div>
              {step.detail ? <strong>{step.label}</strong> : null}
              {renderText(step.detail || step.label)}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** One of a reply's own blocks, from a fenced block of its language. */
export function ReplyBlock({ language, code, complete, renderText }: { language: string; code: string; complete: boolean; renderText: (text: string) => ReactNode }) {
  switch (language) {
    case "svg":
      return <SvgFigure code={code} complete={complete} />;
    case "pills":
      return <Pills code={code} renderText={renderText} />;
    case "cards":
      return <Cards code={code} renderText={renderText} />;
    case "steps":
      return <Steps code={code} renderText={renderText} />;
    default:
      return <aside className="reply-key">{renderText(code.trim())}</aside>;
  }
}
