import type { PptxProjection, PptxSlideProjection } from "./projection-contracts";
import type { PresentationObject } from "../presentation/model";
import { withoutNativeKeys } from "./pptx-authored";
import { ordered, pptxImageReadbackObject } from "./pptx-media-readback";

const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

function paragraphs(value: unknown, includeEmpty = false): string[] {
  const content = record(value);
  if (Array.isArray(content.paragraphs)) return content.paragraphs.flatMap((paragraph) => {
    const runs = record(paragraph).runs;
    if (!Array.isArray(runs)) return [];
    const text = runs.map((run) => String(record(run).text ?? "")).join("");
    return includeEmpty || text.length ? [text] : [];
  });
  const text = typeof value === "string" ? value : typeof content.text === "string" ? content.text : "";
  return text.split(/\r?\n/).filter((line) => includeEmpty || line.length);
}

/** Mirrors Slide.text's paragraph order only where the imported model proves
 * complete coverage. Groups are flat scene parents; their children occur later
 * in the list and must not be counted twice. Chart text is in a separate part. */
export function pptxTextFromObjects(objects: readonly PresentationObject[]): string[] {
  return objects.flatMap((object) => {
    if (object.type === "group" || object.type === "chart") return [];
    if (object.type !== "table") return paragraphs(object.content);
    const rows = record(object.content).rows;
    return Array.isArray(rows) ? rows.flatMap((row) => Array.isArray(row) ? row.flatMap(cell => paragraphs(cell)) : []) : [];
  });
}

/** The object a slide takes its name from: its title box, else the first with words. */
function titleObject(objects: readonly PresentationObject[]) {
  return objects.find((object) => record(object.content).nativeShapeKind === "placeholder") ?? objects.find((object) => pptxTextFromObjects([object]).length > 0);
}

export function pptxTitleFromObjects(objects: readonly PresentationObject[], text = pptxTextFromObjects(objects)): string {
  const title = objects.find((object) => record(object.content).nativeShapeKind === "placeholder");
  if (!title) return text[0] ?? "";
  const firstParagraph = record(title.content).paragraphs;
  const runs = Array.isArray(firstParagraph) ? record(firstParagraph[0]).runs : undefined;
  // projectPresentation reads the first native a:t for a title placeholder.
  return Array.isArray(runs) ? String(record(runs[0]).text ?? "") : paragraphs(title.content)[0] ?? "";
}

/** Native shapeText is a display mirror of the rich paragraphs: it omits
 * empty lines and outer whitespace. The paragraphs are what gets written, so
 * the mirror says what they say. */
function normalizeObjectTextMirror(object: PresentationObject): PresentationObject {
  const content = record(object.content);
  if (object.type !== "text" || !Array.isArray(content.paragraphs) || typeof content.text !== "string") return object;
  return { ...object, content: { ...content, text: paragraphs(content).filter((line) => line.trim()).join("\n").trim() } };
}

/** Resolve derived mirrors only. Every object, table cell, run, style, array
 * order and native-only property remains in the digest. A slide's words are
 * what its objects say; where the file has words no object shows, they stay
 * as they were and the readback is compared by what it kept. */
export function normalizePptxProjectionForReadback(requested: PptxProjection, before: PptxProjection): PptxProjection {
  const previousById = new Map(before.slides.map((slide) => [slide.id, slide]));
  return { ...requested, slides: requested.slides.map((slide) => {
    const previous = previousById.get(slide.id);
    if (!previous) {
      const objects = slide.objects.map((object, index) => ({ ...normalizeObjectTextMirror(object), readingOrder: index }));
      return { ...slide, objects, text: pptxTextFromObjects(objects) };
    }
    const previousObjects = new Map(previous.objects.map((object) => [object.id, object]));
    const previousText = pptxTextFromObjects(previous.objects);
    const nextText = pptxTextFromObjects(slide.objects);
    const coversText = equal(previousText, previous.text);
    const objects = slide.objects.map((value, index) => {
      const object = normalizeObjectTextMirror(value);
      return previousObjects.get(object.id)?.readingOrder === undefined && previousObjects.has(object.id) ? object : { ...object, readingOrder: index };
    });
    return { ...slide, title: followedTitle(slide, objects, previous), objects, text: coversText ? nextText : slide.text };
  }) };
}

/**
 * A slide named by its words is renamed with them, whoever wrote them; a name
 * of its own stays, and so does one whose words only moved to another layer.
 */
function followedTitle(slide: PptxSlideProjection, objects: readonly PresentationObject[], previous: PptxSlideProjection) {
  if (slide.title !== previous.title || previous.title !== pptxTitleFromObjects(previous.objects)) return slide.title;
  const named = titleObject(previous.objects);
  const kept = named && objects.find((object) => object.id === named.id);
  return pptxTitleFromObjects(kept ? [kept] : objects) || slide.title;
}

const LOOKS = ["nativeLook", "nativeColors", "nativeChart", "nativeHole", "nativeLegend", "nativeTextSize", "nativePlaceholder"];

/** Drawn from the file for the page to show, and no part of what the page says. */
function withoutLook(object: PresentationObject): PresentationObject {
  const content = record(object.content);
  if (LOOKS.every((key) => content[key] === undefined)) return object;
  return { ...object, content: Object.fromEntries(Object.entries(content).filter(([key]) => !LOOKS.includes(key))) };
}

/** Shared native readback content; transition is a primary authored field.
 * Object keys are ordered so the digest compares meaning, not field order. */
export function pptxSemanticContent(projection: Pick<PptxProjection, "slides"> & Partial<Pick<PptxProjection, "nativeBinding">>) {
  return ordered(projection.slides.map(({ id, title, text, objects, hidden, background, ownBackground, speakerNotes, transition }: PptxSlideProjection) => ({ id, title, text, objects: projection.nativeBinding ? objects.map((object, index) => pptxImageReadbackObject(onFileGrid(withoutLook(withoutPlaceInFile(object)), projection.nativeBinding!.canvasWidthEmu ?? 12192000), index, projection.nativeBinding!)) : objects, hidden, ...(ownBackground && background ? { background: background.toUpperCase() } : {}), speakerNotes, ...(transition ? { transition } : {}) })));
}

/** An object Spectra drew is the page's own: where the file keeps it says nothing about what it is. */
function withoutPlaceInFile(object: PresentationObject): PresentationObject {
  const content = record(object.content);
  if (!content.nativeAuthored && content.nativeShapeId !== undefined) return object;
  return { ...object, locked: Boolean(object.locked), content: typeof object.content === "string" ? { text: object.content } : withoutNativeKeys(content) };
}

/** The file stores geometry in whole EMUs and rotation in 1/60000 degrees, so
 * a requested position reads back a hair away from what was asked (431.98 →
 * 431.97999). Both sides of the comparison snap to that grid. */
function onFileGrid(object: PresentationObject, canvasWidthEmu: number): PresentationObject {
  const snap = (value: number) => Math.round((value * canvasWidthEmu) / 1000) * 1000 / canvasWidthEmu;
  const geometry = { x: snap(object.x), y: snap(object.y), width: snap(object.width), height: snap(object.height) };
  return { ...object, ...geometry, ...(typeof object.rotation === "number" ? { rotation: Math.round(object.rotation * 60000) / 60000 } : {}) };
}
