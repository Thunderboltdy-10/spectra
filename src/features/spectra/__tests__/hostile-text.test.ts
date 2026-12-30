import { expect, it } from "vitest";
import { documentSections, embedSections } from "../../../../shared/embed-sections";
import { gmailMessage } from "@/lib/connectors/mail-store";
import { parseBlocks, parseInline } from "../ai/harness/authoring/markdown";
import { plainOfMarkup } from "../anchors/locate";
import { compileBrowserArtifact } from "../code/browser-build";
import { SERVER_TOOLS } from "../code/build-server";
import { buildSpectraSandboxDocument } from "../embed/sandbox-protocol";
import { htmlToMarkdown, normalizeOutlineMath } from "../lenses/onenote/outline";
import { isHollowCreateContent } from "../operations/hollow-content";
import { richContentFromHtml } from "../rich-content/html";
import { parseMarkdownInlines, parseSpectraRichContent } from "../rich-content/markdown";

/* Text nobody would write, in the places our servers read other people's
   words. Each reader goes over it once: an expression that starts over from
   every character takes minutes for these. */

const LONG = 200_000;
const of = (piece: string) => piece.repeat(Math.ceil(LONG / piece.length));
const texts = {
  spaces: `a${of(" ")}b`,
  lines: `a${of("\n")}b`,
  tags: of("<"),
  brackets: of("["),
  pictures: of("!["),
  bodies: of("<body "),
  metas: of("<meta "),
  addresses: `<style>${of("url(")}</style>`,
  wide: `<style>url(${of(" ")}</style>`,
  letters: of("a"),
  imports: of("import a "),
  exports: `${of("export {a} ")}`,
  scripts: of('<script src="'),
  stars: of("**a "),
  underlines: of("a _b "),
  dollars: of("$a "),
  ticks: of("`a``"),
  cites: of("[[cite:a"),
  links: `${of("[a")}${"](x)".repeat(20_000)}`,
  quotes: `${of(">")}a`,
  lists: `${of("- ")}a`,
  heading: `# ${of(" ")}b`,
  attributes: `| a |\n| - |\n{a=${of("bcd=")}`,
};
const code = (path: string, source: string) => ({
  runtime: "browser",
  entryFileId: "f",
  files: [{ id: "f", path, name: path, language: path.endsWith(".js") ? "javascript" : "html", source }],
});

const readers: Record<string, (text: string) => unknown> = {
  "a build": (text) => compileBrowserArtifact([{ path: "main.js", source: text }], undefined, SERVER_TOOLS).catch(() => null),
  "a page's frame": (text) => buildSpectraSandboxDocument({ files: code("index.html", text).files, channel: "c", title: "x" }),
  "a check for an empty page": (text) => isHollowCreateContent("code", code("index.html", text)),
  "a check for an empty program": (text) => isHollowCreateContent("code", code("main.js", text)),
  "words in a document": (text) => parseInline(text),
  "a document": (text) => parseBlocks(text),
  "words in a message": (text) => parseMarkdownInlines(text),
  "a message": (text) => parseSpectraRichContent(text),
  "pasted markup": (text) => richContentFromHtml(text),
  "a passage": (text) => plainOfMarkup(text),
  "an embed's parts": (text) => [embedSections("code", code("index.html", text)), documentSections([{ type: "heading", content: text }])],
  "a OneNote page": (text) => [htmlToMarkdown(text), normalizeOutlineMath(`$$${text}$$`)],
  "who an email is from": (text) => gmailMessage({ id: "1", threadId: "1", payload: { headers: [{ name: "From", value: text }] } } as never),
};

for (const [name, read] of Object.entries(readers))
  it(`reads hostile text once: ${name}`, async () => {
    const slow: string[] = [];
    await read("a"); // What starts once, such as the bundler, isn't part of it.
    for (const [kind, text] of Object.entries(texts)) {
      const started = performance.now();
      await read(text);
      const took = performance.now() - started;
      if (took > 1_500) slow.push(`${kind} ${Math.round(took)}ms`);
    }
    expect(slow).toEqual([]);
  }, 50_000);
