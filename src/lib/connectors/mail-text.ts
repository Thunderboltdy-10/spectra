/*
 * An email's words as plain text, for keeping (mail-store.ts): markup and
 * styles gone, entities read, quoted history and long runs of blank lines cut,
 * so what is kept is what was written.
 */

import { withoutElements, withoutTags } from "../../../shared/markup";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(text: string) {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const value = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(value) && value > 0 && value < 0x110000 ? String.fromCodePoint(value) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** Longer than any letter: what comes after is a newsletter's styles or someone's joke. */
const MOST_READ = 2_000_000;

function htmlText(html: string) {
  return decodeEntities(
    withoutTags(
      withoutElements(html, ["script", "style", "head", "title"])
        .replace(/<br\s{0,9}\/?>/gi, "\n")
        .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|table)>/gi, "\n")
        .replace(/<li(?![\w-])[^<>]*>/gi, "- "),
    ),
  );
}

/** Where a reply's quote of the earlier email begins, in the common clients' words. */
const QUOTE_START = /^(On .{4,200} wrote:|-{2,}\s*Original Message\s*-{2,}|From: .+\n(Sent|Date): .+)$/im;

export function mailText(body: string, isHtml: boolean) {
  let text = (isHtml ? htmlText(body.slice(0, MOST_READ)) : body.slice(0, MOST_READ)).replace(/\r\n?/g, "\n");
  const quote = QUOTE_START.exec(text);
  if (quote && quote.index > 40) text = text.slice(0, quote.index);
  return text
    .split("\n")
    .filter((line) => !/^\s*>/.test(line))
    .map((line) => line.replace(/[ \t ]+/g, " ").trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
