"use client";

import { isImageHref } from "../files/image-viewer-host";
import dynamic from "next/dynamic";
import { createContext, createElement, Fragment, memo, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { EquationPreview } from "../editor/equation-preview";
import { spectraBus } from "../events";
import { workRegionFrom } from "../anchors/locate";
import { PaperEmbedSlot } from "../files/paper-stage";
import { HeldPicture, PicturesHeld, usePictureGate } from "../pictures/held-pictures";
import { outsideAddress } from "../pictures/outside-pictures";
import { REPLY_BLOCK_LANGUAGES, ReplyBlock, fenceBareFigures } from "./reply-blocks";
import { CopyButton } from "./copy-button";
import {
  IncrementalRichContentParser,
  richContentFromStored,
  richContentToPlainText,
  type RichBlock,
  type RichInline,
  type RichMark,
  type SpectraRichContentAst,
} from "../rich-content";

/*
 * Spectra's one rich-content renderer.
 *
 * It draws the shared model with exactly the DOM the TipTap editors write
 * (a checklist is `ul[data-type=taskList]`, a callout `aside[data-spectra-
 * callout]`, an equation `div[data-equation]`) and gives no element a style
 * of its own. `.spectra-prose` styles both, so a reply, a comment, a
 * flashcard face and a document read as the same text.
 */

/**
 * Where a verified source lives: a work in the user's library opens in the
 * Side, a web page in a new tab.
 */
export type CitationSource = { id: string; title?: string } & ({ workId: string } | { url: string; picture?: string; pictures?: readonly string[] } | { threadId: string });

type Verified = { ids: ReadonlySet<string>; sources: ReadonlyMap<string, CitationSource> };

/** Inside a reply: its own blocks (figures, pills, cards, steps, key lines) are drawn, not shown as code. */
const InReply = createContext(false);

const ArtifactEmbedById = dynamic(() => import("./artifact-embed-host").then((module) => module.ArtifactEmbedById), { ssr: false });

function webUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/** A link a learner can follow: same-site paths and web pages only. */
function safeHref(value: string) {
  // "/\\elsewhere.com" looks like a path of ours and opens another site.
  if (value.startsWith("/") && !outsideAddress(value)) return value;
  return webUrl(value) ?? (value.startsWith("mailto:") ? value : null);
}

/**
 * Where a picture may come from: a link's places, plus the page's own object
 * URLs, which is how a file read in the viewer shows its embedded pictures.
 */
function safeMediaSrc(value: string) {
  return value.startsWith("blob:") ? value : safeHref(value);
}

/**
 * Opens a verified source where it lives. A work source opens at the place
 * the citation names (its WHERE: a region a search gave, "slide-3", a range,
 * a heading), when the work can find it.
 */
export function openCitationSource(source: CitationSource, where?: string) {
  if ("workId" in source) {
    const region = citationRegion(where);
    void spectraBus.command("work.open", { workId: source.workId, surface: "panel", ...(region ? { region } : {}) });
    return;
  }
  if ("threadId" in source) {
    spectraBus.command("run.openConversation", { runId: source.threadId, threadId: source.threadId });
    return;
  }
  const url = webUrl(source.url);
  if (url) window.open(url, "_blank", "noopener,noreferrer");
}

/** The place a citation's WHERE names; "source" is the writer's placeholder for "the whole source". */
export function citationRegion(where: string | undefined) {
  const id = where?.trim();
  return id && id.toLowerCase() !== "source" ? workRegionFrom(id) : undefined;
}

function Citation({ node, verified }: { node: Extract<RichInline, { type: "citation" }>; verified: Verified }) {
  const text = node.label ?? node.sourceId.replace(/^source:/, "");
  const source = verified.sources.get(node.sourceId);
  const opens = source && ("workId" in source || "threadId" in source || webUrl(source.url));
  if (source && opens) {
    const where = "workId" in source ? "in the Side" : "threadId" in source ? "" : "in a new tab";
    // A work opens in the Side out of the citation (MOTION.md, "Shared elements").
    return <button type="button" data-spectra-citation="" {...("workId" in source ? { "data-life-launch": "" } : {})} onClick={() => openCitationSource(source, node.evidenceIds[0])} title={source.title ? `Verified source: ${source.title}` : "Verified source"} aria-label={`Open the source ${source.title ?? node.label ?? ""} ${where}`.replace(/\s+/g, " ")}>{text}</button>;
  }
  // Verified, but with nowhere to open: no button that does nothing.
  if (source || verified.ids.has(node.sourceId)) return <span data-spectra-citation="" title="Verified source">{text}</span>;
  return <span data-spectra-citation="" data-unverified="" title="Source verification unavailable">{node.label ?? "source"}</span>;
}

const MARK_TAGS: Record<RichMark, string> = { bold: "strong", italic: "em", underline: "u", strike: "s" };

function runStyle(style: Extract<RichInline, { type: "text" }>["style"]): CSSProperties | undefined {
  if (!style) return undefined;
  return {
    ...(style.fontFamily ? { fontFamily: style.fontFamily } : {}),
    // A run's size is in points of the surface it is on: a slide scaled into a thumbnail sets `--rich-pt` smaller.
    ...(style.fontSizePt ? { fontSize: `calc(var(--rich-pt, 1pt) * ${style.fontSizePt})` } : {}),
    ...(style.color ? { color: style.color } : {}),
    // A highlighter is a wash, so the text stays readable on either theme.
    ...(style.highlight ? { backgroundColor: `color-mix(in srgb, ${style.highlight} 45%, transparent)` } : {}),
  };
}

/** Who made a tracked change and when, as its tooltip says it. */
function revisionLabel(node: Extract<RichInline, { type: "revision" }>) {
  const day = node.date && /^\d{4}-\d{2}-\d{2}/.test(node.date) ? node.date.slice(0, 10) : undefined;
  return `${node.kind === "insert" ? "Inserted" : "Deleted"} by ${node.author || "Word"}${day ? ` on ${day}` : ""}`;
}

/** Punctuation straight after a formula stays on its line: "$B$, but" never starts a line with the comma. */
function gluedToMaths(content: readonly RichInline[]) {
  const out: Array<RichInline & { trail?: string }> = [];
  for (const node of content) {
    const before = out.at(-1);
    if (node.type === "text" && before?.type === "inline_math" && !before.trail) {
      const trail = /^[,.;:!?)\]’”%]+/.exec(node.text)?.[0];
      if (trail) {
        before.trail = trail;
        if (node.text.length > trail.length) out.push({ ...node, text: node.text.slice(trail.length) });
        continue;
      }
    }
    out.push(node.type === "inline_math" ? { ...node } : node);
  }
  return out;
}

function Inlines({ content, verified }: { content: readonly RichInline[]; verified: Verified }) {
  return <>{gluedToMaths(content).map((node, index, all) => {
    switch (node.type) {
      case "text": {
        let element: ReactNode = node.text;
        if (node.style) element = <span style={runStyle(node.style)}>{element}</span>;
        for (const mark of [...(node.marks ?? [])].reverse()) element = createElement(MARK_TAGS[mark], null, element);
        return <Fragment key={index}>{element}</Fragment>;
      }
      case "inline_code":
        return <code key={index}>{node.code}</code>;
      case "inline_math": {
        const maths = <span key={index} className="spectra-equation spectra-equation-inline" data-inline-equation="true">
          {node.complete ? <EquationPreview latex={node.math} displayMode={false} forceRender={false} /> : `$${node.math}`}
        </span>;
        return node.trail ? <span key={index} className="whitespace-nowrap">{maths}{node.trail}</span> : maths;
      }
      case "link": {
        const href = safeHref(node.href);
        const inner = <Inlines content={node.content} verified={verified} />;
        if (!href) return <span key={index}>{inner}</span>;
        const external = !href.startsWith("/");
        return <a key={index} href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})} {...(isImageHref(href) ? { "data-view-image": href } : {})}>{inner}</a>;
      }
      case "citation":
        // Two sources in a row are two names, not one word.
        return <Fragment key={index}>{all[index - 1]?.type === "citation" ? ", " : null}<Citation node={node} verified={verified} /></Fragment>;
      case "reference":
        return <button key={index} type="button" data-spectra-work-ref="" data-life-launch="" onClick={() => void spectraBus.command("work.open", { workId: node.workId, surface: "panel" })}>{node.label ?? "Referenced artifact"}</button>;
      case "footnote_ref":
        return <sup key={index} data-footnote-ref="">{node.id}</sup>;
      case "image":
        return safeMediaSrc(node.url) ? <Picture key={index} url={node.url} alt={node.alt} /> : <Fragment key={index}>{node.alt}</Fragment>;
      case "break":
        return <br key={index} />;
      case "revision":
        return createElement(
          node.kind === "insert" ? "ins" : "del",
          { key: index, "data-revision": node.kind, title: revisionLabel(node) },
          <Inlines content={node.content} verified={verified} />,
        );
      case "comment":
        return <mark key={index} data-comment={node.ids.join(" ")}><Inlines content={node.content} verified={verified} /></mark>;
      case "comment_ref":
        return <sup key={index} data-comment-ref={node.id} aria-label={`Comment ${node.label}`}>{node.label}</sup>;
    }
  })}</>;
}

// Code highlighting arrives after the code: the text is there at once and the
// colours land when the highlighter has loaded.
export type HastNode = { type: string; value?: string; tagName?: string; properties?: { className?: string[] }; children?: HastNode[] };
let highlighter: Promise<(code: string, language: string) => HastNode[]> | null = null;

export function loadHighlighter() {
  highlighter ??= import("rehype-highlight").then(({ default: rehypeHighlight }) => {
    // An unknown language is left plain.
    const transform = rehypeHighlight();
    return (code: string, language: string) => {
      const codeNode: HastNode = { type: "element", tagName: "code", properties: { className: [`language-${language}`] }, children: [{ type: "text", value: code }] };
      const tree = { type: "root", children: [{ type: "element", tagName: "pre", properties: {}, children: [codeNode] }] };
      try {
        (transform as (tree: unknown, file: unknown) => void)(tree, { message: () => undefined });
      } catch {
        return [{ type: "text", value: code }];
      }
      return codeNode.children ?? [];
    };
  });
  return highlighter;
}

export function hastToReact(nodes: readonly HastNode[]): ReactNode {
  return nodes.map((node, index) => node.type === "text"
    ? node.value
    : <span key={index} className={node.properties?.className?.join(" ")}>{hastToReact(node.children ?? [])}</span>);
}

function CodeBlock({ code, language }: { code: string; language?: string }) {
  const [highlighted, setHighlighted] = useState<{ code: string; nodes: HastNode[] } | null>(null);
  useEffect(() => {
    if (!language) return;
    let live = true;
    void loadHighlighter().then((highlight) => {
      if (live) setHighlighted({ code, nodes: highlight(code, language) });
    });
    return () => { live = false; };
  }, [code, language]);
  // Its language and a copy button above it, as in any chat; the code itself is the editors' own pre > code.
  return (
    <figure data-code-block="">
      <div data-code-head="" contentEditable={false}>
        <span>{codeLanguageName(language)}</span>
        <CopyButton text={() => code} label="Copy code" />
      </div>
      <pre><code className={language ? `language-${language}` : undefined}>{highlighted?.code === code ? hastToReact(highlighted.nodes) : code}</code></pre>
    </figure>
  );
}

const LANGUAGE_NAMES: Record<string, string> = {
  js: "JavaScript", javascript: "JavaScript", ts: "TypeScript", typescript: "TypeScript", tsx: "TSX", jsx: "JSX",
  py: "Python", python: "Python", sh: "Shell", bash: "Bash", shell: "Shell", ps1: "PowerShell", powershell: "PowerShell",
  html: "HTML", css: "CSS", json: "JSON", sql: "SQL", md: "Markdown", markdown: "Markdown", yaml: "YAML", yml: "YAML",
  java: "Java", c: "C", cpp: "C++", "c++": "C++", cs: "C#", csharp: "C#", go: "Go", rust: "Rust", rs: "Rust", r: "R",
  matlab: "MATLAB", latex: "LaTeX", tex: "LaTeX", text: "Text", txt: "Text", plaintext: "Text",
};
function codeLanguageName(language?: string) {
  if (!language) return "Code";
  return LANGUAGE_NAMES[language.toLowerCase()] ?? language;
}

function align(value?: string): CSSProperties | undefined {
  return value ? { textAlign: value as CSSProperties["textAlign"] } : undefined;
}

const Block = memo(function Block({ block, verified }: { block: RichBlock; verified: Verified }): ReactNode {
  const reply = useContext(InReply);
  switch (block.type) {
    case "paragraph": {
      const picture = pictureParagraph(block.content);
      if (picture) return <PictureFigure pictures={picture.pictures} credit={picture.credit} verified={verified} />;
      return <p style={align(block.align)}><Inlines content={block.content} verified={verified} /></p>;
    }
    case "heading":
      return createElement(`h${block.level}`, { style: align(block.align) }, <Inlines content={block.content} verified={verified} />);
    case "list": {
      const items = block.items.map((item, index) => {
        const body = <Blocks blocks={item.blocks} verified={verified} />;
        if (block.kind !== "task") return <li key={index}>{body}</li>;
        return <li key={index} data-type="taskItem" data-checked={item.checked ? "true" : "false"}>
          <label><input type="checkbox" checked={Boolean(item.checked)} disabled readOnly aria-label={item.checked ? "Done" : "Not done"} /><span /></label>
          <div>{body}</div>
        </li>;
      });
      if (block.kind === "ordered") return <ol start={block.start}>{items}</ol>;
      return <ul {...(block.kind === "task" ? { "data-type": "taskList" } : {})}>{items}</ul>;
    }
    case "quote":
      return <blockquote><Blocks blocks={block.blocks} verified={verified} /></blockquote>;
    case "callout":
      return <aside data-spectra-callout="true" data-callout-type={block.tone} className={`callout callout-${block.tone}`}><Blocks blocks={block.blocks} verified={verified} /></aside>;
    case "code_block":
      return (reply || block.figure) && block.language && REPLY_BLOCK_LANGUAGES.has(block.language)
        ? <ReplyBlock language={block.language} code={block.code} caption={block.info} complete={block.complete} renderText={(text) => <SpectraRichContent content={text} className="reply-block-text" />} />
        : <CodeBlock code={block.code} language={block.language} />;
    case "math_block":
      return block.complete
        ? <div className="spectra-equation spectra-equation-block is-center" data-equation="true"><EquationPreview latex={block.math} displayMode forceRender={false} /></div>
        : <pre data-equation-pending=""><code>{block.math}</code></pre>;
    case "table": {
      const [head, ...rows] = block.header ? block.rows : [undefined, ...block.rows];
      const cells = (row: readonly RichInline[][], tag: "th" | "td") => row.map((cell, index) => createElement(tag, { key: index }, <Inlines content={cell} verified={verified} />));
      return <div className="tableWrapper"><table>
        {head ? <thead><tr>{cells(head, "th")}</tr></thead> : null}
        <tbody>{rows.map((row, index) => row ? <tr key={index}>{cells(row, "td")}</tr> : null)}</tbody>
      </table></div>;
    }
    case "media":
      return safeMediaSrc(block.url)
        ? <PictureFigure pictures={[{ type: "image", url: block.url, alt: block.alt, ...(block.title ? { title: block.title } : {}) }]} credit={[]} verified={verified} />
        : null;
    case "embed":
      return <div data-spectra-reference="" data-reference-id={block.embedId}>
        {block.embedId ? <EmbedPlace embedId={block.embedId} /> : block.workId ? <button type="button" data-spectra-work-ref="" data-life-launch="" onClick={() => void spectraBus.command("work.open", { workId: block.workId!, surface: "panel" })}>{block.label ?? "Referenced artifact"}</button> : null}
      </div>;
    case "rule":
      return <hr />;
    case "source_note":
      return <p data-source-note=""><strong>Source: </strong><Inlines content={block.content} verified={verified} /></p>;
    case "footnote":
      return <p data-footnote=""><sup>{block.footnoteId}</sup> <Inlines content={block.content} verified={verified} /></p>;
  }
});

/** The embedded artifact: live on a page, whole and still where it is drawn for paper. */
function EmbedPlace({ embedId }: { embedId: string }) {
  const onPaper = useContext(PaperEmbedSlot);
  return onPaper ? onPaper(embedId) : <ArtifactEmbedById embedId={embedId} seamless />;
}

function Blocks({ blocks, verified }: { blocks: readonly RichBlock[]; verified: Verified }) {
  // By place: a block that grows is the same element, so what it holds stays drawn.
  return <>{blocks.map((block, index) => <Block key={`${index}:${block.type}`} block={block} verified={verified} />)}</>;
}

const EMPTY_IDS: readonly string[] = [];
const EMPTY_SOURCES: readonly CitationSource[] = [];

/**
 * Draws rich content: Markdown as it streams (`content`), or a model an
 * adapter has already read from a stored format (`ast`).
 */
export const SpectraRichContent = memo(function SpectraRichContent({ content, ast, className, streaming = false, verifiedSourceIds = EMPTY_IDS, sources = EMPTY_SOURCES, reply = false }: {
  className?: string;
  /** A reply in a conversation: its figures and idea blocks are drawn (07, "Replies that show"). */
  reply?: boolean;
  /** True while more of `content` is coming: what is open at its end is closed or held back. */
  streaming?: boolean;
  /** Sources verified without a place to open them. */
  verifiedSourceIds?: readonly string[];
  /** Verified sources and where each opens. */
  sources?: readonly CitationSource[];
} & ({ content: string; ast?: undefined } | { ast: SpectraRichContentAst; content?: undefined })) {
  const parser = useRef<IncrementalRichContentParser | null>(null);
  const model = useMemo(() => {
    if (ast) return ast;
    parser.current ??= new IncrementalRichContentParser();
    return parser.current.replace(reply ? fenceBareFigures(content ?? "") : (content ?? ""), { streaming });
  }, [ast, content, reply, streaming]);
  const verified = useMemo<Verified>(
    () => ({ ids: new Set(verifiedSourceIds), sources: new Map(sources.map((source) => [source.id, source])) }),
    [verifiedSourceIds, sources],
  );
  // Words somebody or the AI wrote just now, not an artifact the person opened: what they load from elsewhere is looked at first.
  const outer = useContext(PicturesHeld);
  const gate = useMemo(
    () => (ast ? outer : { known: new Set([...(outer?.known ?? []), ...sources.flatMap((source) => ("url" in source ? [...(source.picture ? [source.picture] : []), ...(source.pictures ?? [])] : []))]), writing: streaming || Boolean(outer?.writing) }),
    [ast, outer, sources, streaming],
  );
  const blocks = <PicturesHeld.Provider value={gate}><Blocks blocks={model.blocks} verified={verified} /></PicturesHeld.Provider>;
  return <div className={cn("spectra-prose", className)} data-rich-complete={model.complete}>
    {reply ? <InReply.Provider value>{blocks}</InReply.Provider> : blocks}
  </div>;
});

type PictureInline = Extract<RichInline, { type: "image" }>;

/**
 * A paragraph that is pictures, perhaps with where they came from after them
 * (a link, a citation, a few words): shown as a figure rather than words.
 */
export function pictureParagraph(content: readonly RichInline[]): { pictures: PictureInline[]; credit: RichInline[] } | null {
  const shown = content.filter((node) => !(node.type === "break" || (node.type === "text" && !node.text.trim())));
  const pictures = shown.filter((node): node is PictureInline => node.type === "image" && Boolean(safeMediaSrc(node.url)));
  if (!pictures.length || shown[0]?.type !== "image") return null;
  const credit = shown.filter((node) => node.type !== "image");
  const words = credit.reduce((total, node) => total + (node.type === "text" ? node.text.length : 0), 0);
  if (credit.some((node) => !["text", "link", "citation"].includes(node.type)) || words > 160) return null;
  return { pictures, credit };
}

const hostOf = (href: string) => {
  try {
    return new URL(href).hostname.replace(/^www\./, "");
  } catch {
    return href;
  }
};

/** Pictures centred in the column, their description under them and where they came from as a quiet link. */
function PictureFigure({ pictures, credit, verified }: { pictures: PictureInline[]; credit: RichInline[]; verified: Verified }) {
  // A link to the page is shown as its site, never its whole address.
  const source = credit
    .map((node) => (node.type === "link" ? { ...node, content: [{ type: "text" as const, text: hostOf(node.href) }] } : node.type === "text" ? { ...node, text: node.text.replace(/^\s*[-–—(]*\s*(?:source|via|from|credit)\s*:?\s*/i, "").replace(/[)\s]+$/, "") } : node))
    .filter((node) => node.type !== "text" || node.text.trim())
    .flatMap((node, index) => (index && node.type !== "text" ? [{ type: "text" as const, text: " · " }, node] : [node]));
  const several = pictures.length > 1;
  const cite = source.length ? <span className="reply-picture-source"><Inlines content={source} verified={verified} /></span> : null;
  return <figure className="reply-picture" data-count={Math.min(pictures.length, 3)} data-size={several ? undefined : pictureSize(pictures[0]!.title)}>
    <div className="reply-picture-row">{pictures.map((picture, index) => several
      ? <div key={index} className="reply-picture-one"><Picture url={picture.url} alt={picture.alt} />{picture.alt.trim() ? <span className="reply-picture-words">{picture.alt.trim()}</span> : null}</div>
      : <Picture key={index} url={picture.url} alt={picture.alt} />)}</div>
    {(!several && pictures[0]!.alt.trim()) || cite ? <figcaption>
      {several ? null : <span>{pictures[0]!.alt.trim()}</span>}
      {cite}
    </figcaption> : null}
  </figure>;
}

/** The size and place a reply asked for: ![…](address "wide"). Anything else in the quotes is only a title. */
export function pictureSize(title: string | undefined): "small" | "wide" | "beside" | undefined {
  const asked = /^\s*(small|wide|beside)\b/i.exec(title ?? "")?.[1]?.toLowerCase();
  return asked === "small" || asked === "wide" || asked === "beside" ? asked : undefined;
}

/** A picture from the web or a note. One that doesn't load says so, with the way to it. */
function Picture({ url, alt }: { url: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  const gate = usePictureGate();
  if (failed) {
    const outside = outsideAddress(url);
    return <span className="reply-picture-missing" role="note">
      This picture didn&rsquo;t load.{outside ? <> <a href={outside} target="_blank" rel="noopener noreferrer">Open it on {hostOf(outside)}</a></> : null}
    </span>;
  }
  if (!gate.loads(url)) return gate.writing ? null : <HeldPicture address={url} onShow={gate.show} />;
  // User-authored and web media URLs are not known at build time.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={alt} title={alt || undefined} data-view-image={url} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

const NO_SOURCES: Verified = { ids: new Set(), sources: new Map() };

/**
 * A stored text field drawn read-only: a quiz question, a flashcard face, an
 * option, a note. The value is whatever its field wrote (editor HTML or
 * Markdown). `inline` keeps a one-paragraph value inside a line, for an
 * option in a button or a label in a row.
 */
export function SpectraStoredText({ value, fallback = "", inline = false, className }: {
  value: string;
  fallback?: string;
  inline?: boolean;
  className?: string;
}) {
  const ast = useMemo(() => {
    const stored = richContentFromStored(value);
    // A cleared editor still writes `<p></p>`: an empty field reads as its fallback.
    const empty = stored.blocks.every((block) => block.type !== "media" && block.type !== "embed") && !richContentToPlainText(stored).trim();
    return empty ? richContentFromStored(fallback) : stored;
  }, [fallback, value]);
  const only = ast.blocks.length === 1 ? ast.blocks[0] : undefined;
  if (inline && (!only || only.type === "paragraph")) {
    return <span className={cn("spectra-prose spectra-prose-inline", className)}>{only?.type === "paragraph" ? <Inlines content={only.content} verified={NO_SOURCES} /> : null}</span>;
  }
  return <SpectraRichContent ast={ast} className={className} />;
}
