/*
 * The page every Spectra email is set on, from the web app and from Convex
 * alike: the app's paper, ink and violet, the prism, and a thin band of the
 * app's accents across the top of the card, the light the prism splits.
 * Tables and inline styles only, because mail clients read nothing else. The
 * serif is Newsreader and the sans Figtree where the reader's client loads
 * them, Georgia and the system sans where it doesn't. Light only: a client's
 * own dark mode inverts it more faithfully than a second palette it may ignore.
 */

export const EMAIL_INK = {
  page: "#f3f1ec",
  paper: "#fcfbf8",
  rule: "#e6e3dd",
  ink: "#1d1b21",
  secondary: "#58524b",
  tertiary: "#6b655d",
  violet: "#6a4de8",
} as const;

/** The app's accents in spectrum order, for the band. */
const SPECTRUM = ["#6a4de8", "#2e8fd4", "#159b76", "#d89a28", "#e8703c", "#ef684f"];

export const EMAIL_SERIF = "Newsreader, Georgia, 'Times New Roman', serif";
export const EMAIL_SANS = "Figtree, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

const SITE = "https://spectra.ink";

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Where the prism is fetched from: the email's own site, unless a mail client couldn't reach it. */
export function emailImageOrigin(origin?: string) {
  try {
    const url = new URL(origin ?? SITE);
    return url.protocol === "https:" && !/^(localhost|127\.|\[::1\])/.test(url.hostname) ? url.origin : SITE;
  } catch {
    return SITE;
  }
}

/** A paragraph in the body's voice. `html` is trusted markup; escape what a person typed first. */
export function emailParagraph(html: string, tone: "body" | "quiet" = "body") {
  const color = tone === "body" ? EMAIL_INK.ink : EMAIL_INK.secondary;
  const size = tone === "body" ? 16 : 13;
  return `<p style="margin:0 0 16px;font-family:${EMAIL_SANS};font-size:${size}px;line-height:1.6;color:${color};">${html}</p>`;
}

/** The one thing an email asks the reader to do. */
export function emailAction(label: string, href: string) {
  const url = escapeHtml(href);
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;"><tr><td style="border-radius:999px;background:${EMAIL_INK.ink};"><a href="${url}" style="display:inline-block;padding:14px 26px;font-family:${EMAIL_SANS};font-size:15px;font-weight:600;line-height:1;color:#ffffff;text-decoration:none;border-radius:999px;">${escapeHtml(label)}</a></td></tr></table>`;
}

function band() {
  const cells = SPECTRUM.map((colour) => `<td style="height:4px;line-height:4px;font-size:0;background:${colour};">&nbsp;</td>`).join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;"><tr>${cells}</tr></table>`;
}

export function emailPage({
  preheader,
  title,
  body,
  footer,
  origin,
  width = 560,
}: {
  preheader: string;
  title: string;
  body: string;
  footer: string;
  /** The Spectra site the email belongs to, for its prism. */
  origin?: string;
  /** Wider for an email with charts. */
  width?: number;
}) {
  const prism = escapeHtml(new URL("/icon-192.png", emailImageOrigin(origin)).href);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<link href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;600&family=Newsreader:opsz,wght@6..72,500&display=swap" rel="stylesheet">
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:${EMAIL_INK.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${EMAIL_INK.page};">
<tr><td align="center" style="padding:36px 16px 40px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:${width}px;">
<tr><td style="padding:0 4px 18px;">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="vertical-align:middle;"><img src="${prism}" width="30" height="30" alt="Spectra" style="display:block;width:30px;height:30px;border:0;"></td>
<td style="vertical-align:middle;padding-left:9px;font-family:${EMAIL_SERIF};font-size:21px;font-weight:500;letter-spacing:-0.01em;color:${EMAIL_INK.ink};">Spectra</td>
</tr></table>
</td></tr>
<tr><td style="background:${EMAIL_INK.paper};border:1px solid ${EMAIL_INK.rule};border-radius:16px;overflow:hidden;">
${band()}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:34px 34px 18px;">
<h1 style="margin:0 0 14px;font-family:${EMAIL_SERIF};font-size:30px;font-weight:500;line-height:1.18;letter-spacing:-0.015em;color:${EMAIL_INK.ink};">${escapeHtml(title)}</h1>
${body}
</td></tr></table>
</td></tr>
<tr><td style="padding:18px 6px 0;font-family:${EMAIL_SANS};font-size:12px;line-height:1.6;color:${EMAIL_INK.tertiary};">${footer}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
