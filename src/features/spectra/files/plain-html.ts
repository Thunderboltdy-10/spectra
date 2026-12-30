import { richContentFromStored } from "../rich-content/adapters";
import type { RichBlock, RichInline, RichMark } from "../rich-content/ast";

/*
 * Stored text (a card's side, a question) as the plain HTML other programs
 * read: tags alone, no classes, with equations in the way each program writes
 * them.
 */

export type HtmlWriter = {
  /** An equation as this program reads it. */
  math: (latex: string, block: boolean) => string;
  /** An embed, as its pictures. */
  embed?: (embedId: string) => string;
};

export const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const MARKS: Record<RichMark, string> = { bold: "b", italic: "i", underline: "u", strike: "s" };
const safe = (href: string) => (/^(?:https?:|mailto:|data:image\/)/i.test(href) ? href : "");

export function plainHtml(value: string, writer: HtmlWriter): string {
  const inline = (part: RichInline): string => {
    switch (part.type) {
      case "text": {
        const css = [part.style?.color ? `color:${part.style.color}` : "", part.style?.highlight ? `background-color:${part.style.highlight}` : ""].filter(Boolean).join(";");
        const words = (part.marks ?? []).reduce((inner, mark) => `<${MARKS[mark]}>${inner}</${MARKS[mark]}>`, escapeHtml(part.text));
        return css ? `<span style="${escapeHtml(css)}">${words}</span>` : words;
      }
      case "inline_code": return `<code>${escapeHtml(part.code)}</code>`;
      case "inline_math": return writer.math(part.math, false);
      case "link": return safe(part.href) ? `<a href="${escapeHtml(part.href)}">${part.content.map(inline).join("")}</a>` : part.content.map(inline).join("");
      case "image": return safe(part.url) ? `<img src="${escapeHtml(part.url)}" alt="${escapeHtml(part.alt)}">` : escapeHtml(part.alt);
      case "break": return "<br>";
      case "revision": return part.kind === "delete" ? "" : part.content.map(inline).join("");
      case "comment": return part.content.map(inline).join("");
      case "citation": case "reference": return escapeHtml(part.label ?? "");
      case "footnote_ref": return `<sup>${escapeHtml(part.id)}</sup>`;
      default: return "";
    }
  };
  const all = (parts: readonly RichInline[]) => parts.map(inline).join("");
  const block = (part: RichBlock): string => {
    switch (part.type) {
      case "paragraph": case "source_note": case "footnote": return `<p>${all(part.content)}</p>`;
      case "heading": return `<h${part.level}>${all(part.content)}</h${part.level}>`;
      case "list": {
        const tag = part.kind === "ordered" ? "ol" : "ul";
        return `<${tag}${part.start && part.start !== 1 ? ` start="${part.start}"` : ""}>${part.items.map((item) => `<li>${item.checked === undefined ? "" : item.checked ? "☑ " : "☐ "}${blocks(item.blocks)}</li>`).join("")}</${tag}>`;
      }
      case "quote": case "callout": return `<blockquote>${part.blocks.map(block).join("")}</blockquote>`;
      case "code_block": return `<pre><code>${escapeHtml(part.code)}</code></pre>`;
      case "math_block": return writer.math(part.math, true);
      case "table": return `<table border="1">${part.rows.map((row, index) => `<tr>${row.map((cell) => (part.header && index === 0 ? `<th>${all(cell)}</th>` : `<td>${all(cell)}</td>`)).join("")}</tr>`).join("")}</table>`;
      case "media": return safe(part.url) ? `<img src="${escapeHtml(part.url)}" alt="${escapeHtml(part.alt)}">` : escapeHtml(part.alt);
      case "embed": return (part.embedId && writer.embed?.(part.embedId)) || escapeHtml(part.label ?? "");
      case "rule": return "<hr>";
    }
  };
  // One paragraph alone needs no paragraph round it.
  const blocks = (parts: readonly RichBlock[]) => (parts.length === 1 && parts[0]!.type === "paragraph" ? all(parts[0]!.content) : parts.map(block).join(""));
  return blocks(richContentFromStored(value).blocks);
}
