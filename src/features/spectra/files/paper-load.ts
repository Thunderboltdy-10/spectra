import { getArtifactAssets, getSpectraArtifact, type SpectraArtifact } from "../data/api";
import { requestSpectra } from "../data/request";
import { codeAtPage } from "../../../../shared/embed-sections";
import { fileViewKind } from "./file-kind";
import { normalizeCodeContent } from "../code/model";
import { normalizePresentationContent } from "../presentation/model";
import { embedIdsIn, loadEmbeds, type ReadyEmbeds } from "./embed-loads";
import type { ExportNotes } from "./export-notes";
import type { ExportWork } from "./export-plan";
import type { PaperWork } from "./paper";
import { codeKey, visualKey, type Stills } from "./paper-embed";
import { openContent } from "./open-works";
import { linkedChartWorks } from "./slide-embeds";
import { makesPage, stillOfCode, stillOfVisual, type Still } from "./stills";

/*
 * A work read whole before anything is made of it: its content, its pictures,
 * its embeds and what is inside them, and a still of whatever runs. Every
 * format starts from this, so none of them finds a part that isn't there.
 */

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
/** What runs is started a few at a time: each is a page of its own. */
const RUN_AT_ONCE = 3;

/** The visuals drawn into a document, by their HTML. */
function visualsIn(value: unknown, found = new Map<string, string>()): Map<string, string> {
  if (Array.isArray(value)) for (const entry of value) visualsIn(entry, found);
  else if (value && typeof value === "object") {
    const node = value as Json;
    const visual = node.type === "visual" ? record(node.attrs) : record(record(node.attrs).visual);
    if (typeof visual.html === "string" && visual.html) found.set(visual.html, String(visual.title ?? ""));
    else for (const entry of Object.values(node)) if (entry && typeof entry === "object") visualsIn(entry, found);
  }
  return found;
}

async function pictureStill(url: string): Promise<Still> {
  const response = await requestSpectra(url, { cache: "no-store" });
  if (!response.ok) throw new Error("It couldn't be read.");
  const bytes = await response.blob();
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("It couldn't be read."));
    reader.readAsDataURL(bytes);
  });
  const image = new Image();
  image.src = data;
  await image.decode();
  return framed(data, image.naturalWidth, image.naturalHeight);
}
const framed = (data: string, width: number, height: number): Still => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><image href="${data}" width="${width}" height="${height}"/></svg>`, width, height, plain: false });

/** A page of an embedded PDF, as sharp as print needs it. */
async function pdfStill(url: string, number = 1): Promise<Still & { pages: number }> {
  const { loadPdfjs, pdfParts } = await import("@/lib/pdfjs");
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ url, ...pdfParts(pdfjs.version) });
  // One with a password can't be shown here.
  task.onPassword = () => void task.destroy();
  try {
    const pdf = await task.promise;
    const page = await pdf.getPage(Math.min(Math.max(1, number), pdf.numPages));
    const own = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 1_800 / Math.max(1, own.width) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise;
    return { ...framed(canvas.toDataURL("image/jpeg", 0.92), 620, Math.round((620 * viewport.height) / viewport.width)), pages: pdf.numPages };
  } finally {
    void task.destroy();
  }
}

const fileAddress = (artifactId: string) => `/api/spectra/native?artifactId=${encodeURIComponent(artifactId)}`;

/** A still of everything that runs, or is a file, in a work and its embeds. */
async function drawStills(own: { kind: string; content: unknown; artifactId: string; title: string }, embeds: ReadyEmbeds, notes: ExportNotes): Promise<Stills> {
  const stills = new Map<string, Still | { failed: string }>();
  const work: Array<[string, () => Promise<Still>]> = [];
  const visuals = own.kind === "document" ? visualsIn(own.content) : new Map<string, string>();
  for (const { embed, content, part } of embeds.values()) {
    const source = embed.source;
    if (source?.blueprintKey === "document") visualsIn(content, visuals);
    if (source?.blueprintKey === "code" && makesPage(normalizeCodeContent(content)))
      for (const section of part.sections.length ? part.sections : [undefined])
        work.push([codeKey(embed.embedId, section?.id), () => stillOfCode(source.artifactId, section ? codeAtPage(normalizeCodeContent(content), section.id) : content, source.title ?? "", { width: part.width ?? 720, resources: embed.runtimeResources })]);
    if (source?.blueprintKey === "resource") {
      const kind = fileViewKind(undefined, source.title ?? "") ?? (source.nativeFormat ? fileViewKind(undefined, `file.${source.nativeFormat}`) : null);
      const url = fileAddress(source.artifactId);
      if (kind === "image") work.push([codeKey(embed.embedId), () => pictureStill(url)]);
      if (kind === "pdf") for (const section of part.sections.length ? part.sections : [undefined]) work.push([codeKey(embed.embedId, section?.id), async () => {
        const still = await pdfStill(url, Number(section?.id) || 1);
        if (still.pages > 1 && !section) notes.say(`${source.title ?? "A PDF"} shows its first page of ${still.pages}.`);
        return still;
      }]);
    }
  }
  for (const [html, title] of visuals) work.push([visualKey(html), () => stillOfVisual(html, title)]);
  if (own.kind === "code" && makesPage(normalizeCodeContent(own.content))) work.push([codeKey("self"), () => stillOfCode(own.artifactId, own.content, own.title)]);
  for (let at = 0; at < work.length; at += RUN_AT_ONCE)
    await Promise.all(work.slice(at, at + RUN_AT_ONCE).map(async ([key, draw]) => {
      stills.set(key, await draw().catch((error: unknown) => ({ failed: error instanceof Error ? error.message : "It couldn't be drawn." })));
    }));
  return stills;
}

export type LoadedWork = PaperWork & { artifact: SpectraArtifact };

/** Everything a work is made of, read and ready. */
export async function loadPaperWork(work: ExportWork, notes: ExportNotes): Promise<LoadedWork> {
  const { artifact } = await getSpectraArtifact(work.artifactId);
  const kind = artifact.blueprintKey ?? work.kind;
  // Open on the page, it goes as it stands there.
  const content = work.part ?? openContent(work.artifactId) ?? artifact.content;
  const pictured = ["presentation", "flashcard_deck", "quiz", "whiteboard", "document"].includes(kind);
  const [assets, linked, embeds] = await Promise.all([
    pictured ? getArtifactAssets(work.artifactId).then((found) => found.assets, () => []) : [],
    kind === "presentation" ? Promise.all(linkedChartWorks(normalizePresentationContent(content)).map((id) => getSpectraArtifact(id).then((found) => found.artifact, () => null))) : [],
    embedIdsIn(kind, content).length ? loadEmbeds(kind, content) : new Map(),
  ]);
  const title = (work.part ? work.title : artifact.title) || work.title || "Untitled";
  const own = { kind, content, artifactId: work.artifactId, title };
  return { ...own, artifact, assets, linked: (linked as Array<SpectraArtifact | null>).filter((found): found is SpectraArtifact => Boolean(found)), embeds, stills: await drawStills(own, embeds, notes), notes };
}

export { drawStills };
