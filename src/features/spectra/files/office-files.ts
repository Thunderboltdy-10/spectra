import { getSpectraArtifactComments } from "../data/api";
import { standInFont } from "../office-fonts";
import type { DocumentJsonNode } from "../lenses/document-projection";
import { keptFile } from "./export-works";
import { documentNodes, quizNodes, wordParts } from "./office-document";
import { officePieces } from "./office-embeds";
import { lonePictures } from "./office-pictures";
import type { LonePart } from "./paper";
import type { LoadedWork } from "./paper-load";
import { slideEmbedId } from "./slide-embeds";

/*
 * Word, PowerPoint and Excel files. A work kept as an Office file is that
 * file; one made anew would lose what only the file holds.
 */

type Node = DocumentJsonNode;

const kept = async (work: LoadedWork, format: string) => (work.artifact.nativeFormat === format ? (await keptFile(work.artifactId).catch(() => null))?.bytes ?? null : null);

/** Open comments as Word's own, on the block each is about; answers stand under their comment. */
async function withComments(work: LoadedWork, nodes: Node[], from: number): Promise<{ nodes: Node[]; next: number }> {
  const comments = await getSpectraArtifactComments(work.artifactId).then((found) => (found.comments ?? []).filter((comment) => comment.status !== "deleted" && comment.status !== "resolved"), () => null);
  if (!comments) work.notes.say("The comments couldn't be read, so they aren't in the file.");
  const first = (comments ?? []).filter((comment) => !comment.parentCommentId).sort((a, b) => a.createdAt - b.createdAt);
  if (!first.length) return { nodes, next: from };
  const written = (node: Node): boolean => node.type === "paragraph" || node.type === "heading";
  const out = structuredClone(nodes) as Node[];
  const all: Node[] = [];
  const collect = (list: readonly Node[]) => { for (const node of list) { if (written(node)) all.push(node); collect(node.content ?? []); } };
  collect(out);
  if (!all.length) return { nodes, next: from };
  // A comment on a list or a table stands on its first words.
  const holding = (id: string) => { let found: Node | undefined; const look = (list: readonly Node[]) => { for (const node of list) { if (found) return; if (node.attrs?.blockId === id) { found = written(node) ? node : all.find((words) => inside(node, words)); return; } look(node.content ?? []); } }; look(out); return found; };
  const inside = (node: Node, wanted: Node): boolean => node === wanted || Boolean(node.content?.some((child) => inside(child, wanted)));
  let id = from;
  for (const comment of first) {
    const block = holding(comment.anchor.regionId) ?? all[0]!;
    const answers = (comments ?? []).filter((other) => other.parentCommentId === comment._id).sort((a, b) => a.createdAt - b.createdAt);
    const author = comment.author?.name || "Someone";
    const native = (boundary: "start" | "end" | "reference"): Node => ({
      type: "wordCommentBoundary",
      attrs: { native: { kind: "commentBoundary", commentId: String(id), boundary, ...(boundary === "start" ? { comment: { author, initials: author.split(/\s+/).map((word) => word[0]).join("").slice(0, 3).toUpperCase(), date: new Date(comment.createdAt).toISOString(), text: [comment.body, ...answers.map((answer) => `${answer.author?.name || "Someone"}: ${answer.body}`)].join("\n") } } : {}) } },
    });
    block.content = [native("start"), ...(block.content ?? []), native("end"), native("reference")];
    id += 1;
  }
  return { nodes: out, next: id };
}

/** Documents, one after another, or a quiz. The first one's paper and styles are the file's. */
export async function wordFile(loaded: readonly LoadedWork[]): Promise<Uint8Array> {
  const only = loaded.length === 1 ? loaded[0]! : null;
  const own = only?.kind === "document" ? await kept(only, "docx") : null;
  if (own) return own;
  const { documentCopyLook, exportDocxCopy } = await import("../lenses/docx-adapter");
  const content: Node[] = [];
  const pictures = new Map<string, Parameters<typeof keep>[1]>();
  function keep(key: string, value: { bytes: Uint8Array; svg?: string }) { pictures.set(key, value); }
  let comment = 1;
  for (const [index, work] of loaded.entries()) {
    const made = work.kind === "quiz" ? { nodes: quizNodes(work), next: comment } : await withComments(work, documentNodes(work), comment);
    comment = made.next;
    const parts = await wordParts(work, made.nodes);
    // Two works can each have a picture of the same name of their own.
    const named = (node: Node): Node => ({ ...node, ...(node.type === "image" && node.attrs?.assetId ? { attrs: { ...node.attrs, assetId: `${index}|${String(node.attrs.assetId)}` } } : {}), ...(node.content ? { content: node.content.map(named) } : {}) });
    parts.pictures.forEach((picture, key) => keep(`${index}|${key}`, picture));
    if (index) content.push({ type: "pageBreak" });
    content.push(...(parts.json.content ?? []).map(named));
  }
  const { stillPicture } = await import("./office-pictures");
  const { visualKey } = await import("./paper-embed");
  const { bytes, conversion } = await exportDocxCopy({ type: "doc", content }, {
    ...documentCopyLook(loaded[0]!.content),
    resolveAsset: async ({ assetId }) => (assetId ? pictures.get(assetId) : undefined),
    drawFigure: async (html) => {
      const still = loaded.map((work) => work.stills.get(visualKey(html))).find((found) => found && "svg" in found);
      if (!still || !("svg" in still)) throw new Error("It couldn't be drawn.");
      const picture = await stillPicture(still, still.plain ? html : undefined);
      return { bytes: picture.bytes, shownWidth: picture.width, shownHeight: picture.height, ...(picture.svg ? { svg: picture.svg } : {}) };
    },
  });
  for (const note of conversion.notes) if (note.level !== "exact") loaded[0]!.notes.say(note.message);
  return new Uint8Array(bytes);
}

export async function powerpointFile(work: LoadedWork): Promise<Uint8Array> {
  const own = await kept(work, "pptx");
  if (own) return own;
  const [{ normalizePresentationContent }, { buildPresentationPptx }, { linkedChartValues }] = await Promise.all([import("../presentation/model"), import("../presentation/io"), import("../presentation/linked-chart")]);
  const deck = normalizePresentationContent(work.content);
  if (!deck.slides.length) throw new Error("This deck has no slides yet.");
  // A deck with no fonts of its own is in Spectra's.
  const fonts = [deck.theme.fonts?.heading, deck.theme.fonts?.body].map((family) => standInFont(family || "Manrope")).filter(Boolean);
  if (fonts[0]) work.notes.say(`The words are in ${fonts[0]}, as other computers don't have Spectra's own font.`);
  type Piece = NonNullable<NonNullable<Parameters<typeof buildPresentationPptx>[2]>["embeds"]> extends ReadonlyMap<string, infer P> ? P : never;
  const embeds = new Map<string, Piece>(), numbers = new Map<string, readonly number[]>(), lone: LonePart[] = [], pictured = new Set<string>();
  for (const slide of deck.slides)
    for (const object of slide.objects) {
      if (object.hidden) continue;
      if (object.type === "chart") {
        const values = linkedChartValues(object, work.linked);
        if (values) numbers.set(object.id, values);
        if (values === null) work.notes.say(`A graph on slide ${deck.slides.indexOf(slide) + 1} has its last numbers, as the sheet it follows couldn't be read.`);
      }
      const embedId = slideEmbedId(object);
      if (!embedId) continue;
      const pieces = officePieces(work.embeds.get(embedId), work.stills, work.notes), [piece] = pieces;
      // One thing of PowerPoint's own fills the place; anything more is a picture of it all.
      const plain = pieces.length === 1 && piece!.kind === "chart" && !piece!.chart.trendline && !piece!.chart.series.some((series) => series.errors);
      if (pieces.length === 1 && piece!.kind === "table" && piece!.rows.length <= 14) embeds.set(object.id, piece as Piece);
      else if (plain) embeds.set(object.id, piece as Piece);
      else {
        lone.push({ key: object.id, embedId, box: { width: object.width, height: object.height } });
        if (piece?.kind !== "missing") pictured.add(object.id);
      }
    }
  for (const [id, [picture]] of await lonePictures(work, lone)) if (picture) embeds.set(id, { kind: "picture", bytes: picture.bytes, ...(picture.svg ? { svg: picture.svg } : {}) });
  for (const id of pictured) if (embeds.has(id)) work.notes.add("an embed", "embeds", "[a picture|pictures] in the file, as PowerPoint has nothing like [it|them]", id);
  const FATE = { picture: ["a picture", "pictures", "left out, as it couldn't be read"], video: ["a video", "videos", "left out, as PowerPoint can't play it from the file"], embed: ["an embed", "embeds", "left out, as it couldn't be read"] } as const;
  const blob = await buildPresentationPptx(deck, work.assets, { embeds, numbers, lost: (what, id) => { const [one, many, fate] = FATE[what]; work.notes.add(one, many, fate, id); } });
  return new Uint8Array(await blob.arrayBuffer());
}

export async function excelFile(work: LoadedWork): Promise<Uint8Array> {
  const own = await kept(work, "xlsx");
  if (own) return own;
  const [{ normalizeSheetsContent }, { xlsxLens }, { xlsxProjectionFromContent }, office] = await Promise.all([
    import("../sheets/model"),
    import("../lenses/xlsx-lens"),
    import("../lenses/office-content"),
    import("@ariadng/office/xlsx"),
  ]);
  const workbook = normalizeSheetsContent(work.content);
  // The fresh workbook's one seed sheet takes the first sheet's place.
  const empty = await xlsxLens.open(await office.Workbook.create().save(), "enhanced");
  const seed = empty.projection.sheets[0]?.id;
  const content = seed
    ? { ...workbook, sheets: workbook.sheets.map((sheet, index) => (index === 0 ? { ...sheet, id: seed } : sheet)), activeSheetId: workbook.activeSheetId === workbook.sheets[0]?.id ? seed : workbook.activeSheetId }
    : workbook;
  return new Uint8Array((await xlsxLens.materialize({ projection: xlsxProjectionFromContent(content, empty.projection), carry: empty.preservedCarry })) as unknown as ArrayBuffer);
}
