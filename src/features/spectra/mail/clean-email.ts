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

/**
 * The frame's whole page: the email on white paper, whatever Spectra's theme,
 * because most emails are written for white. The policy lets no script run
 * and no remote picture load unless images are shown.
 */
export function emailDocument(clean: string, showImages: boolean) {
  const images = showImages ? "img-src data: https: http:;" : "img-src data:;";
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${images} style-src 'unsafe-inline'; font-src data: https:;"><base target="_blank"><style>
html,body{margin:0;padding:0;background:#fff;color:#1b1b1f}
body{padding:20px 24px 28px;font:14px/1.55 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif;overflow-wrap:anywhere}
img{max-width:100%;height:auto}
img[data-held]{display:inline-block;min-width:24px;min-height:16px;background:repeating-linear-gradient(135deg,#f1f1f4 0 6px,#e7e7ec 6px 12px);border-radius:4px}
table{max-width:100%}
a{color:#3b5bdb}
a[data-misleading]{background:#fff1c2;outline:1px dashed #d9a400;border-radius:3px}
blockquote{margin:0 0 0 6px;padding-left:12px;border-left:2px solid #d7d7de;color:#4a4a55}
pre{white-space:pre-wrap}
</style></head><body>${clean}</body></html>`;
}
