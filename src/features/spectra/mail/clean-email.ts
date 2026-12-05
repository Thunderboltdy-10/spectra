import DOMPurify, { type DOMPurify as Purifier } from "dompurify";

/*
 * An email's HTML made safe to show (docs/workspace/05-mail.md, "The page"):
 * no scripts, forms or frames; tracking pixels gone; remote pictures held back
 * until the person says "Show images"; and a link whose words show a
 * different address from where it goes is marked. What comes out is shown in
 * a sandboxed frame with no scripts, under a policy that blocks remote
 * pictures again in case anything slipped through.
 */

export type CleanEmail = {
  html: string;
  /** Remote pictures held back. */
  blocked: number;
  /** Links whose words name another address than where they go. */
  misleading: number;
};

type Options = { showImages: boolean; inline?: Record<string, string> };

let purifier: Purifier | null = null;
let current: { options: Options; blocked: number; misleading: number } | null = null;

const hostOf = (value: string) => {
  try {
    return new URL(value.includes("://") ? value : `https://${value}`).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
};

/** The words of a link that look like an address: "example.com", "https://example.com/x". */
const LOOKS_LIKE_ADDRESS = /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/i;

function setUp(): Purifier {
  if (purifier) return purifier;
  const instance = DOMPurify(window);
  instance.addHook("afterSanitizeAttributes", (node) => {
    if (!current) return;
    const element = node as Element;
    if (element.tagName === "IMG") {
      const src = element.getAttribute("src") ?? "";
      const width = Number(element.getAttribute("width"));
      const height = Number(element.getAttribute("height"));
      // A picture a pixel or two across only tells the sender the email was opened.
      if ((width > 0 && width <= 2) || (height > 0 && height <= 2)) {
        element.removeAttribute("src");
        element.removeAttribute("srcset");
        element.setAttribute("style", "display:none");
      } else if (src.startsWith("cid:")) {
        const found = current.options.inline?.[src.slice(4).replace(/^<|>$/g, "")];
        if (found) element.setAttribute("src", found);
        else element.removeAttribute("src");
      } else if (/^https?:/i.test(src) && !current.options.showImages) {
        element.removeAttribute("src");
        element.removeAttribute("srcset");
        element.setAttribute("data-held", "");
        current.blocked += 1;
      }
    }
    if (element.hasAttribute("background") && !current.options.showImages) {
      element.removeAttribute("background");
      current.blocked += 1;
    }
    const style = element.getAttribute("style");
    if (style && /url\(/i.test(style) && !current.options.showImages) {
      element.setAttribute("style", style.replace(/url\([^)]*\)/gi, "none"));
      current.blocked += 1;
    }
    if (element.tagName === "A") {
      const href = element.getAttribute("href") ?? "";
      if (/^(https?:|mailto:)/i.test(href)) {
        element.setAttribute("target", "_blank");
        element.setAttribute("rel", "noopener noreferrer nofollow");
        const words = (element.textContent ?? "").trim();
        const shown = LOOKS_LIKE_ADDRESS.test(words) ? hostOf(words) : null;
        const goes = href.startsWith("mailto:") ? null : hostOf(href);
        if (shown && goes && shown !== goes && !goes.endsWith(`.${shown}`)) {
          element.setAttribute("data-misleading", "");
          element.setAttribute("title", `This link goes to ${goes}, not ${shown}`);
          current.misleading += 1;
        } else if (goes) {
          element.setAttribute("title", goes);
        }
      } else if (!href.startsWith("#")) {
        element.removeAttribute("href");
      }
    }
  });
  purifier = instance;
  return instance;
}

export function cleanEmail(html: string, options: Options): CleanEmail {
  if (typeof window === "undefined") return { html: "", blocked: 0, misleading: 0 };
  const instance = setUp();
  current = { options, blocked: 0, misleading: 0 };
  try {
    const clean = instance.sanitize(html, {
      WHOLE_DOCUMENT: false,
      FORBID_TAGS: ["script", "form", "input", "button", "textarea", "select", "iframe", "frame", "object", "embed", "link", "meta", "base", "svg", "math"],
      FORBID_ATTR: ["srcdoc", "formaction", "ping"],
      ADD_ATTR: ["target"],
      ALLOW_DATA_ATTR: false,
    });
    return { html: String(clean), blocked: current.blocked, misleading: current.misleading };
  } finally {
    current = null;
  }
}

/** How the email sits on the page: in the theme's own ink, on the sheet's own ground. */
export type EmailLook = { text: string; link: string; quote: string; muted: string; paper: boolean; sheet?: string };

/** An email that sets its own colours or backgrounds. */
export const paintsItself = (html: string) => /bgcolor\s*=|background(?:-color)?\s*:|\scolor\s*:|<font[^>]+color/i.test(html);

/** The theme's ink for emails, read once from the page. */
export function themeLook(_html?: string): EmailLook {
  const fallback: EmailLook = { text: "#1b1b1f", link: "#3b5bdb", quote: "#d7d7de", muted: "#4a4a55", paper: false };
  if (typeof window === "undefined") return fallback;
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, otherwise: string) => style.getPropertyValue(name).trim() || otherwise;
  return {
    text: read("--text-primary", fallback.text),
    link: read("--brand-primary", fallback.link),
    quote: read("--border-strong", fallback.quote),
    muted: read("--text-secondary", fallback.muted),
    paper: false,
    sheet: read("--bg-primary", "#ffffff"),
  };
}

type Rgba = [number, number, number, number];
let canvas: CanvasRenderingContext2D | null = null;

/** Any CSS colour as rgba numbers (0-255, alpha 0-1); the canvas reads what a regex can't. */
function rgba(colour: string): Rgba | null {
  const plain = colour.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/);
  if (plain) {
    const alpha = plain[4] === undefined ? 1 : plain[4].endsWith("%") ? parseFloat(plain[4]) / 100 : parseFloat(plain[4]);
    return [Number(plain[1]), Number(plain[2]), Number(plain[3]), alpha];
  }
  if (typeof document === "undefined") return null;
  canvas ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!canvas) return null;
  canvas.clearRect(0, 0, 1, 1);
  canvas.fillStyle = "rgba(0,0,0,0)";
  canvas.fillStyle = colour;
  canvas.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = canvas.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a / 255];
}

function luminance([r, g, b]: Rgba) {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

const contrast = (a: Rgba, b: Rgba) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

/** White, black and the greys between: the ground an email paints for itself, not a colour it means. */
const neutral = ([r, g, b]: Rgba) => Math.max(r, g, b) - Math.min(r, g, b) < 26;

/**
 * Sets an email on Spectra's sheet rather than on its own slab: every white,
 * black or grey ground it paints goes, and any words or rules left too faint on
 * the sheet take the theme's ink (so a dark email reads on a light theme and a
 * light one on a dark theme). Grounds that mean something, a coloured button or
 * banner, stay with their own words untouched. Runs in the frame after it loads.
 */
export function fitEmailToTheme(doc: Document, look: EmailLook) {
  const sheet = rgba(look.sheet ?? "#ffffff");
  const ink = rgba(look.text);
  const muted = rgba(look.muted);
  const view = doc.defaultView;
  if (!sheet || !ink || !view || !doc.body) return;
  const visit = (element: Element, ground: Rgba | null) => {
    if (!(element instanceof view.HTMLElement) || element.tagName === "IMG" || element.tagName === "STYLE") return;
    const style = view.getComputedStyle(element);
    let own = ground;
    const back = rgba(style.backgroundColor);
    const hasPicture = style.backgroundImage && style.backgroundImage !== "none";
    if (back && back[3] > 0.4 && !hasPicture) {
      if (neutral(back)) {
        element.style.setProperty("background-color", "transparent", "important");
        element.removeAttribute("bgcolor");
      } else own = back;
    }
    // Only words on the sheet itself are recoloured; a coloured ground keeps its own.
    if (!own) {
      const words = rgba(style.color);
      if (words && contrast(words, sheet) < 3.2) element.style.setProperty("color", look.text, "important");
      if (style.borderTopStyle !== "none" && parseFloat(style.borderTopWidth) > 0) {
        const rule = rgba(style.borderTopColor);
        if (rule && neutral(rule) && contrast(rule, sheet) < 1.6 && muted) element.style.setProperty("border-color", look.muted, "important");
      }
    }
    for (const child of Array.from(element.children)) visit(child, own);
  };
  visit(doc.body, null);
}

export function emailDocument(clean: string, showImages: boolean, look?: EmailLook) {
  const images = showImages ? "img-src data: https: http:;" : "img-src data:;";
  const ink = look ?? { text: "#1b1b1f", link: "#3b5bdb", quote: "#d7d7de", muted: "#4a4a55", paper: true };
  const ground = ink.paper ? "#fff" : "transparent";
  // The frame paints nothing of its own: fitEmailToTheme takes the email's grounds away once it loads.
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${images} style-src 'unsafe-inline'; font-src data: https:;"><base target="_blank"><style>
html,body{margin:0;padding:0;background:${ground};color:${ink.text};color-scheme:${ink.paper ? "light" : "normal"}}
body{padding:${ink.paper ? "20px 24px 28px" : "4px 0 28px"};font:14.5px/1.6 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif;overflow-wrap:anywhere}
img{max-width:100%;height:auto}
img[data-held]{display:inline-block;min-width:24px;min-height:16px;background:repeating-linear-gradient(135deg,rgba(128,128,140,.12) 0 6px,rgba(128,128,140,.2) 6px 12px);border-radius:6px}
table{max-width:100%}
a{color:${ink.link}}
a[data-misleading]{background:#fff1c2;color:#5c4400;outline:1px dashed #d9a400;border-radius:3px}
blockquote{margin:0 0 0 6px;padding-left:12px;border-left:2px solid ${ink.quote};color:${ink.muted}}
pre{white-space:pre-wrap}
hr{border:0;border-top:1px solid ${ink.quote};margin:18px 0}
</style></head><body>${clean}</body></html>`;
}
