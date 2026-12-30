import { documentChartOf, documentChartSvg } from "../lenses/document-chart";
import type { DocumentJsonNode } from "../lenses/document-projection";
import { sniffOfficeRasterMedia } from "../lenses/office-media";
import { richContentFromProseMirror } from "../rich-content/prosemirror";
import { richContentToMarkdown } from "../rich-content/serialize";
import { exportFileNames } from "./export-plan";
import type { MadeFile } from "./export-works";
import { documentNodes, wordParts } from "./office-document";
import { visualKey } from "./paper-embed";
import type { LoadedWork } from "./paper-load";
import { stillPicture } from "./office-pictures";

/*
 * A document as Markdown any program reads: its words, and beside it the
 * pictures it shows. Tables, equations and footnotes are written as Markdown;
 * graphs and what runs are pictures.
 */

type Node = DocumentJsonNode;
const CHART = { width: 720, height: 420 };

export async function markdownFiles(loaded: LoadedWork): Promise<MadeFile[]> {
  const { json, pictures } = await wordParts(loaded, documentNodes(loaded), "Markdown");
  const files: MadeFile[] = [];
  const names = new Map<string, string>();
  const keep = (key: string, bytes: Uint8Array, mediaType: string) => {
    const known = names.get(key);
    if (known) return known;
    const extension = mediaType === "image/svg+xml" ? "svg" : mediaType === "image/jpeg" ? "jpg" : "png";
    const name = `pictures/${files.length + 1}.${extension}`;
    files.push({ name, mediaType, bytes });
    names.set(key, name);
    return name;
  };
  const picture = (src: string, alt: string): Node => ({ type: "image", attrs: { src, alt } });
  let graphs = 0;
  const change = async (node: Node): Promise<Node> => {
    const attrs = node.attrs ?? {};
    if (node.type === "image") {
      const key = String(attrs.assetId ?? ""), held = pictures.get(key);
      return held ? picture(keep(key, held.bytes, sniffOfficeRasterMedia(held.bytes) ?? "image/png"), String(attrs.alt ?? "")) : node;
    }
    if (node.type === "chart") {
      const chart = documentChartOf(attrs.data);
      graphs += 1;
      if (chart) return picture(keep(`chart:${graphs}`, new TextEncoder().encode(documentChartSvg(chart, CHART.width, CHART.height)), "image/svg+xml"), chart.title || "Graph");
    }
    if (node.type === "visual") {
      const key = visualKey(String(attrs.html ?? "")), still = loaded.stills.get(key), title = String(attrs.title || "Visual");
      if (still && "svg" in still) return picture(keep(key, (await stillPicture(still)).bytes, "image/png"), title);
      loaded.notes.say(`“${title}” is named, not shown. ${still?.failed ?? "It couldn't be drawn."}`);
      return { type: "paragraph", content: [{ type: "text", text: title }] };
    }
    // A citation is written as it reads on the page.
    if (node.type === "spectraCitation") {
      const native = attrs.native as { text?: string } | undefined;
      return { type: "text", text: String(attrs.label ?? native?.text ?? "") || " " };
    }
    return node.content ? { ...node, content: await Promise.all(node.content.map(change)) } : node;
  };
  const doc = await change(json);
  while (graphs) loaded.notes.add("a graph", "graphs", "[a picture|pictures] beside the text, as Markdown has no graphs", `${graphs--}`);
  const text = `${richContentToMarkdown(richContentFromProseMirror(doc as never)).trim()}\n`;
  return [{ name: exportFileNames([loaded.title], "md")[0]!, mediaType: "text/markdown;charset=utf-8", bytes: new TextEncoder().encode(text) }, ...files];
}
