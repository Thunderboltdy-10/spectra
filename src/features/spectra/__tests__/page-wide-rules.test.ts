// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A rule for "any element that comes after another" (`* + *`, `~ *`, a bare
 * `:nth-child(…)`) makes the browser work out the style of everything behind
 * whatever is put on the page: every menu and dialog restyled the whole app.
 * A count on a plain tag (`.dots > span:nth-child(2)`) does it too, since every
 * span is counted before its parent is looked at. Rules name what they are for:
 * `:not(:first-child)`, `.item:nth-child(2)` or `:is(.dots > span):nth-child(2)`.
 */
const sheets = [...readFileSync("src/app/globals.css", "utf8").matchAll(/@import "\.\.\/(styles\/[\w-]+\.css)"/g)].map((match) => match[1]!);
/** The landing pages load their own. */
const landing = readdirSync("src/styles").filter((file) => file.startsWith("spectra-landing")).map((file) => `styles/${file}`);

/** The selectors of a sheet, without what stands inside `:has(…)`, which is matched the other way round. */
function selectorsOf(css: string) {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...plain.matchAll(/([^{}]+)\{/g)]
    .map((match) => match[1]!.trim())
    .filter((selector) => !selector.startsWith("@"))
    .map((selector) => selector.replace(/:has\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, ""));
}

describe("page-wide rules", () => {
  it("reads every sheet the app loads", () => expect(sheets.length).toBeGreaterThan(40));

  it("has no rule that matches anything after anything", () => {
    const found = [...sheets, ...landing].flatMap((sheet) =>
      selectorsOf(readFileSync(`src/${sheet}`, "utf8"))
        .filter((selector) => /\*\s*[+~]\s*\*|(^|[\s>+~(,])(\*|[a-z][a-z0-9]*)?:(nth-|(first|last|only)-of-type)/.test(selector))
        .map((selector) => `${sheet}: ${selector}`),
    );
    expect(found).toEqual([]);
  });
});

/**
 * What holds the page must not be styled by what is inside it. `[data-tabbed]:has(.button) .row`
 * restyled all of the app (4,300 elements) each time one was added anywhere, which is
 * several times a second while Spectra writes. The part says so itself, with an attribute on `html`.
 */
it("never asks what holds the page about what is inside it", () => {
  const holders = /(^|[\s>+~(,])(html|body|main|\[data-(tabbed|shell-sheet|split-host)\]|\.spectra-(sheet|app-shell))(\[[^\]]*\]|\.[\w-]+|:not\([^)]*\))*:has\(/;
  // Only looked at when what they style is there: the question about cookies, and Setup's stage.
  const rare = /\.cookie-ask|data-spectra-setup/;
  const found = sheets.flatMap((sheet) =>
    [...readFileSync(`src/${sheet}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{/g)]
      .map((match) => match[1]!.trim())
      .filter((selector) => holders.test(selector) && !rare.test(selector))
      .map((selector) => `${sheet}: ${selector}`),
  );
  expect(found).toEqual([]);
});

/** The opening tags of buttons in a file, whole, arrow functions included. */
function buttonTags(source: string) {
  const tags: string[] = [];
  for (const match of source.matchAll(/<(?:button|Button|motion\.button)\b/g)) {
    let depth = 0;
    let quote = "";
    let at = match.index + match[0].length;
    for (; at < source.length; at += 1) {
      const char = source[at]!;
      if (quote) quote = char === quote && source[at - 1] !== "\\" ? "" : quote;
      else if (`"'\``.includes(char)) quote = char;
      else if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;
      else if (char === ">" && depth === 0) break;
    }
    tags.push(source.slice(match.index, at));
  }
  return tags;
}

/**
 * A button is words and a glyph, never a box: it says itself in its tone and
 * its wash (components/ui/button.tsx). What is picked rather than pressed (an
 * answer, a card, a tick) may still have an edge.
 */
const PICKED = /role="(radio|checkbox|option|tab)"|aria-(pressed|checked|current)|text-left|selected|Selected/;

it("draws no border around a button", () => {
  const files = ["src/features", "src/components"]
    .flatMap((root) => readdirSync(root, { recursive: true, encoding: "utf8" }).map((file) => `${root}/${file.replaceAll("\\", "/")}`))
    .filter((file) => file.endsWith(".tsx") && !/__tests__|-lab|landing/.test(file));
  const found = files.flatMap((file) =>
    buttonTags(readFileSync(file, "utf8"))
      .filter((tag) => /[\s"'`]border(\s|$)/.test(tag) && !PICKED.test(tag))
      .map((tag) => `${file}: ${tag.replace(/\s+/g, " ").slice(0, 160)}`),
  );
  expect(found).toEqual([]);
});
