import { estimateTextHeight, estimateTextOverflow } from "../../../presentation/audit";
import {
  DECK_FAMILIES,
  currentDesign,
  designDeck,
  designIdeas,
  designerRefusal,
  type DeckFamily,
} from "../../../presentation/designer";
import {
  PRESENTATION_LAYOUT_IDS,
  applyPresentationLayout,
  ensurePresentationReadingOrders,
  fitGeneratedSlide,
  isPresentationLayoutId,
  presentationLayoutRoleIssues,
  type PresentationLayoutId,
} from "../../../presentation/layouts";
import {
  createPresentationObject,
  normalizePresentationContent,
  presentationObjectParagraphs,
  presentationObjectText,
  retextPresentationParagraphs,
  withPresentationObjectParagraphs,
  withPresentationObjectText,
  type PresentationContent,
  type PresentationObject,
  type PresentationObjectType,
  type PresentationParagraph,
  type PresentationSlide,
  type PresentationTextRun,
} from "../../../presentation/model";
import { settleLabels } from "../../../widgets/figure-labels";
import { drawIcons } from "../../../components/figure-icons";
import { notFoundMessage } from "./locate";
import { AuthoringError, type IdFactory, defaultIdFactory, isPlaceholder, record, text, truncate } from "./shared";

/*
 * Presentations are authored as slide operations. The model says what is on a
 * slide (layout, title, body, visual, notes); the studio's own layout engine
 * places it. Nothing here invents copy: a layout that wants a visual and has
 * none is reported in the readback instead of being filled with placeholder
 * text.
 *
 * Designer is the studio's own finishing pass, and the model runs it the same
 * way: a new deck is designed at the end unless the spec says "design":
 * "none", the design op re-designs a deck or one slide, and a slide that wears
 * a design keeps it when an edit moves its objects.
 */

export type VisualSpec =
  | {
      type: "chart";
      chartType?: "bar" | "column" | "line" | "pie" | "area";
      title?: string;
      categories: string[];
      series: Array<{ name: string; values: number[] }>;
      alt?: string;
    }
  | { type: "table"; rows: string[][]; alt?: string }
  | { type: "shape"; text: string }
  | { type: "diagram"; code: string; alt?: string };

export type SlideSpec = {
  layout?: PresentationLayoutId;
  title?: string;
  /** One text box; lines starting "- " or "1. " become bullets. An array makes one box per entry (columns, ideas). */
  body?: string | string[];
  visual?: VisualSpec | null;
  notes?: string;
};

export type ThemeSpec = {
  name?: string;
  background?: string;
  heading?: string;
  body?: string;
  accent?: string;
  headingFont?: string;
  bodyFont?: string;
};

export type PresentationEditOp =
  | ({ op: "add_slide"; position?: number } & SlideSpec)
  | ({ op: "update_slide"; slide: number } & SlideSpec)
  | { op: "delete_slide"; slide: number }
  | { op: "move_slide"; slide: number; to: number }
  | ({ op: "set_theme" } & ThemeSpec)
  | { op: "replace"; find: string; replace: string; all?: boolean }
  | { op: "design"; look?: string; slide?: number };

export type PresentationSpec = { slides: SlideSpec[]; theme?: ThemeSpec; design?: DeckFamily | "none" };

const DECK_LOOKS = new Set<string>(DECK_FAMILIES.map((family) => family.id));

const VISUAL_TYPES = new Set<PresentationObjectType>(["image", "video", "chart", "shape", "embed", "table"]);
const CHART_TYPES = new Set(["bar", "column", "line", "pie", "area"]);

function emptyDeck(): PresentationContent {
  return { theme: { id: "spectra-default" }, slides: [] };
}

function inlineRuns(line: string): PresentationTextRun[] {
  const runs: PresentationTextRun[] = [];
  const pattern = /\*\*(.+?)\*\*/g;
  let last = 0;
  for (const match of line.matchAll(pattern)) {
    if (match.index! > last) runs.push({ text: line.slice(last, match.index) });
    runs.push({ text: match[1]!, bold: true });
    last = match.index! + match[0].length;
  }
  if (last < line.length || !runs.length) runs.push({ text: line.slice(last) });
  return runs;
}

/** Plain lines with optional "- " and "1. " bullets become native paragraphs. */
export function bodyParagraphs(value: string): PresentationParagraph[] {
  return value
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line, index, lines) => line.trim() || (index > 0 && index < lines.length - 1))
    .map((raw) => {
      const indent = /^\s*/.exec(raw)![0].length;
      const level = Math.min(4, Math.floor(indent / 2));
      const line = raw.trim();
      const bullet = /^[-*•]\s+/.exec(line);
      const numbered = /^\d+[.)]\s+/.exec(line);
      const textLine = line.slice((bullet ?? numbered)?.[0].length ?? 0);
      return {
        runs: inlineRuns(textLine),
        ...(bullet ? { bullet: "bullet" as const } : numbered ? { bullet: "numbered" as const } : {}),
        ...(level ? { level } : {}),
      };
    });
}

function paragraphsText(paragraphs: PresentationParagraph[]) {
  return paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join("")).join("\n");
}

function newObject(type: PresentationObjectType, ordinal: number, ids: IdFactory): PresentationObject {
  return { ...createPresentationObject(type, ordinal), id: ids("object") };
}

/** A text box with no size of its own: the layout sets its words at what fits. */
function unsizedText(ordinal: number, ids: IdFactory): PresentationObject {
  const object = newObject("text", ordinal, ids);
  const { fontSize: _fontSize, fontWeight: _fontWeight, ...style } = object.style ?? {};
  return { ...object, style };
}

function textObject(value: string, ordinal: number, ids: IdFactory, asCard = false): PresentationObject {
  const paragraphs = bodyParagraphs(value);
  const object = asCard ? newObject("shape", ordinal, ids) : unsizedText(ordinal, ids);
  object.content = asCard
    ? { shape: "rounded-rectangle", text: paragraphsText(paragraphs) }
    : { text: paragraphsText(paragraphs), paragraphs };
  return object;
}

function titleObject(value: string, ordinal: number, ids: IdFactory) {
  const object = unsizedText(ordinal, ids);
  object.content = { text: value.trim() };
  return object;
}

const MAX_DIAGRAM_CODE = 60_000;

function visualObject(spec: VisualSpec, ordinal: number, ids: IdFactory, label: string): PresentationObject {
  switch (spec.type) {
    case "chart": {
      const categories = Array.isArray(spec.categories) ? spec.categories.map(String) : [];
      if (!categories.length) throw new AuthoringError(`${label}: visual.categories is empty.`);
      if (!Array.isArray(spec.series) || !spec.series.length)
        throw new AuthoringError(`${label}: visual.series needs at least one series.`);
      const series = spec.series.map((entry, index) => {
        const values = Array.isArray(entry?.values) ? entry.values.map(Number) : [];
        if (values.length !== categories.length || values.some((value) => !Number.isFinite(value)))
          throw new AuthoringError(
            `${label}: visual.series[${index}].values must hold ${categories.length} numbers, one per category.`,
          );
        return { name: String(entry.name ?? `Series ${index + 1}`), categories, values };
      });
      const chartType = spec.chartType && CHART_TYPES.has(spec.chartType) ? spec.chartType : "bar";
      const object = newObject("chart", ordinal, ids);
      object.content = { chartType, ...(spec.title ? { title: spec.title } : {}), categories, series, showLegend: series.length > 1 };
      object.altText = spec.alt?.trim() || `${chartType} chart${spec.title ? ` of ${spec.title}` : ""}`;
      return object;
    }
    case "table": {
      const rows = Array.isArray(spec.rows) ? spec.rows.map((row) => (Array.isArray(row) ? row.map(String) : [])) : [];
      if (!rows.length || !rows[0]!.length) throw new AuthoringError(`${label}: visual.rows is empty.`);
      const width = Math.max(...rows.map((row) => row.length));
      const object = newObject("table", ordinal, ids);
      object.content = { rows: rows.map((row) => [...row, ...Array(width - row.length).fill("")]) };
      object.altText = spec.alt?.trim() || `Table with ${rows.length} rows`;
      return object;
    }
    case "shape": {
      const object = newObject("shape", ordinal, ids);
      object.content = { shape: "rounded-rectangle", text: String(spec.text ?? "").trim() };
      return object;
    }
    case "diagram": {
      const code = String(spec.code ?? "").trim();
      if (!code) throw new AuthoringError(`${label}: visual.code is empty. Give the SVG or HTML that draws the diagram.`);
      if (code.length > MAX_DIAGRAM_CODE)
        throw new AuthoringError(`${label}: visual.code is ${code.length} characters; keep a diagram under ${MAX_DIAGRAM_CODE}.`);
      if (!/^(<\?xml[^>]*>\s*)?<(svg|!doctype|html|div|canvas|style|script)[\s>]/i.test(code))
        throw new AuthoringError(`${label}: visual.code must start with <svg or be an HTML page.`);
      const object = newObject("embed", ordinal, ids);
      object.content = { diagram: { code: drawIcons(settleLabels(code), "html") } };
      object.altText = spec.alt?.trim() || "Diagram";
      return object;
    }
    default:
      throw new AuthoringError(`${label}: visual.type must be chart, table, shape or diagram.`);
  }
}

function slideNumber(deck: PresentationContent, value: unknown, label: string, field = "slide") {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > deck.slides.length)
    throw new AuthoringError(
      `${label}: ${field} must be a slide number from 1 to ${deck.slides.length}${deck.slides.length ? "" : " (the deck has no slides)"}.`,
    );
  return number - 1;
}

function layoutOf(spec: SlideSpec, fallback: PresentationLayoutId, label: string): PresentationLayoutId {
  if (spec.layout === undefined) return fallback;
  if (!isPresentationLayoutId(spec.layout))
    throw new AuthoringError(`${label}: layout "${String(spec.layout)}" is unknown. Use one of ${PRESENTATION_LAYOUT_IDS.join(", ")}.`);
  return spec.layout;
}

function defaultLayout(spec: SlideSpec, index: number): PresentationLayoutId {
  const bodies = Array.isArray(spec.body) ? spec.body.length : spec.body?.trim() ? 1 : 0;
  if (spec.visual) return bodies ? "title-visual-text" : "full-bleed";
  if (!bodies) return index === 0 ? "title-only" : "statement";
  if (Array.isArray(spec.body) && spec.body.length === 3) return "three-ideas";
  if (Array.isArray(spec.body) && spec.body.length === 2) return "two-column";
  return "title-content";
}

function titleOf(slide: PresentationSlide) {
  return slide.objects.find((object) => object.type === "text" && !object.hidden);
}

function bodyObjects(slide: PresentationSlide, title: PresentationObject | undefined) {
  return slide.objects.filter(
    (object) =>
      object.id !== title?.id &&
      (object.type === "text" ||
        (object.type === "shape" && slide.layoutId === "three-ideas" && presentationObjectText(object).trim())),
  );
}

/** A box given newly written words: its lines keep the look of the lines they stand for, and what was written bold is bold. */
function withBodyWords(before: PresentationObject, written: PresentationObject): PresentationObject {
  const value = presentationObjectText(written);
  if (typeof before.content === "string") return { ...before, content: value };
  const paragraphs = record(written.content).paragraphs;
  if (!Array.isArray(paragraphs)) return withPresentationObjectText(before, value);
  const lines = Array.isArray(record(before.content).paragraphs)
    ? presentationObjectParagraphs(before)
    : presentationObjectText(before).split("\n").map((line) => ({ runs: [{ text: line }] }));
  const worded = retextPresentationParagraphs(lines, value);
  return withPresentationObjectParagraphs(before, (paragraphs as PresentationParagraph[]).map((paragraph, index) => {
    const line = worded[index];
    if (!line) return paragraph;
    const { bullet: _bullet, level: _level, ...rest } = line;
    return {
      ...rest,
      ...(paragraph.bullet ? { bullet: paragraph.bullet } : {}),
      ...(paragraph.level ? { level: paragraph.level } : {}),
      runs: withBold(line.runs, paragraph.runs),
    };
  }));
}

/** Runs with what the Markdown made bold made bold too; the two hold the same words. */
function withBold(runs: PresentationTextRun[], written: PresentationTextRun[]): PresentationTextRun[] {
  if (!written.some((run) => run.bold)) return runs;
  const bold = written.flatMap((run) => Array.from({ length: run.text.length }, () => run.bold === true));
  const out: PresentationTextRun[] = [];
  let at = 0;
  for (const run of runs)
    for (const char of run.text) {
      const next = { ...run, ...(bold[at] ? { bold: true } : {}), text: char };
      at += char.length;
      const last = out[out.length - 1];
      if (last && JSON.stringify({ ...last, text: "" }) === JSON.stringify({ ...next, text: "" })) last.text += char;
      else out.push(next);
    }
  return out.length ? out : runs;
}

function fillSlide(
  slide: PresentationSlide,
  spec: SlideSpec,
  layout: PresentationLayoutId,
  ids: IdFactory,
  label: string,
) {
  let title = titleOf(slide);
  if (spec.title !== undefined) {
    const value = String(spec.title).trim();
    slide.title = value;
    if (title) Object.assign(title, withPresentationObjectText(title, value));
    else if (value) {
      title = titleObject(value, slide.objects.length + 1, ids);
      slide.objects.unshift(title);
    }
  }
  if (spec.body !== undefined) {
    const old = bodyObjects(slide, title);
    const entries = (Array.isArray(spec.body) ? spec.body : [spec.body]).map(text).filter((entry) => entry.trim());
    const gone = new Set(old.slice(entries.length).map((object) => object.id));
    slide.objects = slide.objects.filter((object) => !gone.has(object.id));
    entries.forEach((entry, index) => {
      const written = textObject(entry, slide.objects.length + 1, ids, layout === "three-ideas");
      const before = old[index];
      if (!before) slide.objects.push(written);
      else if (before.type !== written.type) slide.objects[slide.objects.indexOf(before)] = written;
      // The box stays: its place, its size, its animations and the look of its words.
      else Object.assign(before, withBodyWords(before, written));
    });
  }
  if (spec.visual !== undefined) {
    const visuals = new Set(
      slide.objects.filter((object) => object.id !== title?.id && VISUAL_TYPES.has(object.type) &&
        !(object.type === "shape" && layout === "three-ideas")).map((object) => object.id),
    );
    slide.objects = slide.objects.filter((object) => !visuals.has(object.id));
    if (spec.visual) slide.objects.push(visualObject(spec.visual, slide.objects.length + 1, ids, label));
  }
  if (spec.notes !== undefined) slide.speakerNotes = String(spec.notes);
}

function newSlide(ids: IdFactory): PresentationSlide {
  return {
    id: ids("slide"),
    title: "",
    layoutId: "title-content",
    transition: { kind: "fade", durationMs: 350 },
    objects: [],
    speakerNotes: "",
  };
}

function layoutSlide(deck: PresentationContent, index: number, layout: PresentationLayoutId) {
  applyPresentationLayout(deck, index, layout, { createMissing: false, mode: "generated" });
  // Grow text boxes to their copy, as the studio's generated layout does.
  fitGeneratedSlide(deck, deck.slides[index]!, new Set());
}

function applyTheme(deck: PresentationContent, spec: ThemeSpec, label: string) {
  const tokens = { ...(deck.theme.tokens ?? {}) };
  for (const key of ["background", "heading", "body", "accent"] as const) {
    const value = spec[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || !value.trim())
      throw new AuthoringError(`${label}: ${key} must be a colour such as "#123456".`);
    tokens[key] = value.trim();
  }
  deck.theme = {
    ...deck.theme,
    id: deck.theme.id === "spectra-default" && spec.name ? "custom" : deck.theme.id,
    ...(spec.name ? { name: spec.name } : {}),
    tokens,
    fonts: {
      ...deck.theme.fonts,
      ...(spec.headingFont ? { heading: spec.headingFont } : {}),
      ...(spec.bodyFont ? { body: spec.bodyFont } : {}),
    },
  };
}

/** Some of a box's words replaced: the new ones keep the look of the old, even where they ran across two. */
function replaceInObject(object: PresentationObject, find: string, replace: string, all: boolean) {
  const current = presentationObjectText(object);
  if (!current.includes(find)) return object;
  return withPresentationObjectText(object, all ? current.split(find).join(replace) : current.replace(find, () => replace));
}

function countIn(haystack: string, needle: string) {
  return haystack.split(needle).length - 1;
}

function replaceAcrossDeck(deck: PresentationContent, op: { find: string; replace: string; all?: boolean }, label: string) {
  if (!op.find) throw new AuthoringError(`${label}: \`find\` is empty.`);
  let total = 0;
  for (const slide of deck.slides) {
    for (const object of slide.objects) total += countIn(presentationObjectText(object), op.find);
    total += countIn(slide.speakerNotes ?? "", op.find);
  }
  if (!total)
    throw new AuthoringError(
      notFoundMessage(label, "find", op.find, deck.slides.flatMap((slide) => [...slide.objects.map(presentationObjectText), slide.speakerNotes ?? ""]).join("\n"), "any slide or the notes"),
    );
  if (total > 1 && !op.all)
    throw new AuthoringError(`${label}: \`find\` text appears ${total} times. Include more text, or set "all": true.`);
  for (const slide of deck.slides) {
    slide.objects = slide.objects.map((object) => replaceInObject(object, op.find, op.replace, Boolean(op.all)));
    const title = titleOf(slide);
    if (title) slide.title = presentationObjectText(title);
    if (slide.speakerNotes?.includes(op.find))
      slide.speakerNotes = op.all ? slide.speakerNotes.split(op.find).join(op.replace) : slide.speakerNotes.replace(op.find, () => op.replace);
  }
}

/** Re-wears a slide's look after an edit moved its objects; a look that no longer fits is dropped. */
function keepDesign(deck: PresentationContent, index: number, look: string | undefined) {
  if (!look || designerRefusal(deck, index)) return;
  const idea = designIdeas(deck, index).find((candidate) => candidate.id === look);
  if (idea) deck.slides[index] = idea.slide;
}

/** Type floors: a heading stays a heading, body stays readable from the back of a room. */
const SETTLE_FLOOR = { title: 22, body: 14 } as const;

function textSize(object: PresentationObject) {
  const value = Number(object.style?.fontSize);
  return Number.isFinite(value) && value > 0 ? value : 21;
}

/**
 * The last word on fit. Layouts and looks size type from estimates; where a
 * box still cannot hold its words the type comes down a point at a time to a
 * floor, so a finished deck never shows "Text overflows this object" and the
 * model is not sent round again to shorten a heading it was asked for (F10).
 */
export function settleSlideText(slide: PresentationSlide) {
  const visible = slide.objects.filter((object) => !object.hidden);
  const title = visible.find((object) => object.type === "text");
  for (const object of visible) {
    const words = object.type === "text" || (object.type === "shape" && presentationObjectText(object).trim());
    if (!words || !object.height || !object.width) continue;
    const floor = object.id === title?.id ? SETTLE_FLOOR.title : SETTLE_FLOOR.body;
    let size = textSize(object);
    // The same inner room the studio's own fit keeps.
    while (size > floor && estimateTextHeight(object) > object.height - 8) {
      size -= 1;
      object.style = { ...object.style, fontSize: size };
    }
  }
}

/** Designer over the whole deck in one family of looks, or one look on one slide. */
function applyDesign(deck: PresentationContent, op: Extract<PresentationEditOp, { op: "design" }>, label: string) {
  if (op.slide === undefined) {
    const look = op.look ?? "rule";
    if (!DECK_LOOKS.has(look))
      throw new AuthoringError(`${label}: look for the whole deck must be one of ${[...DECK_LOOKS].join(", ")}.`);
    deck.slides.forEach(settleSlideText);
    // A slide that still has a problem keeps its layout, so the readback can name what it is missing.
    const designed = designDeck(deck, look as DeckFamily);
    deck.slides = deck.slides.map((slide, index) => (slideProblems(slide, index).length ? slide : designed[index]!));
    return;
  }
  const at = slideNumber(deck, op.slide, label);
  const refusal = designerRefusal(deck, at);
  if (refusal) throw new AuthoringError(`${label}: ${refusal}`);
  const ideas = designIdeas(deck, at);
  const idea = op.look ? ideas.find((candidate) => candidate.id === op.look) : ideas[0];
  if (!idea)
    throw new AuthoringError(`${label}: this slide's looks are ${ideas.map((candidate) => candidate.id).join(", ")}.`);
  deck.slides[at] = idea.slide;
}

/** Applies slide operations to a copy of the deck. Throws naming the failing op. */
export function applyPresentationEdits(
  content: unknown,
  ops: PresentationEditOp[],
  ids: IdFactory = defaultIdFactory(),
): PresentationContent {
  const deck = content ? normalizePresentationContent(structuredClone(content)) : emptyDeck();
  if (!Array.isArray(ops) || !ops.length) throw new AuthoringError("No operations were given.");
  // Only slides this edit touched are settled: a student's own type elsewhere stays as it is.
  const touched = new Set<string>();
  let touchedAll = false;
  ops.forEach((op, index) => {
    const label = `Edit ${index + 1} (${String(op?.op)})`;
    switch (op?.op) {
      case "add_slide": {
        const at = op.position === undefined ? deck.slides.length : Number(op.position) - 1;
        if (!Number.isInteger(at) || at < 0 || at > deck.slides.length)
          throw new AuthoringError(`${label}: position must be from 1 to ${deck.slides.length + 1}.`);
        if (!op.title?.trim() && !op.body && !op.visual)
          throw new AuthoringError(`${label}: a slide needs a title, body or visual.`);
        const layout = layoutOf(op, defaultLayout(op, at), label);
        const slide = newSlide(ids);
        deck.slides.splice(at, 0, slide);
        fillSlide(slide, op, layout, ids, label);
        layoutSlide(deck, at, layout);
        settleSlideText(deck.slides[at]!);
        touched.add(slide.id);
        break;
      }
      case "update_slide": {
        const at = slideNumber(deck, op.slide, label);
        const slide = deck.slides[at]!;
        const current = isPresentationLayoutId(slide.layoutId) ? slide.layoutId : "title-content";
        const layout = layoutOf(op, current, label);
        const look = currentDesign(slide);
        slide.layoutId = layout;
        const boxes = () => slide.objects.map((object) => object.id).join();
        const before = boxes();
        fillSlide(slide, op, layout, ids, label);
        // New words in the same boxes leave the slide as it was arranged.
        if (op.layout === undefined && boxes() === before) settleSlideText(slide);
        else if (op.layout !== undefined || op.body !== undefined || op.visual !== undefined) {
          layoutSlide(deck, at, layout);
          keepDesign(deck, at, look);
        }
        touched.add(deck.slides[at]!.id);
        break;
      }
      case "delete_slide": {
        const at = slideNumber(deck, op.slide, label);
        if (deck.slides.length === 1) throw new AuthoringError(`${label}: a presentation keeps at least one slide.`);
        deck.slides.splice(at, 1);
        break;
      }
      case "move_slide": {
        const from = slideNumber(deck, op.slide, label);
        const to = slideNumber(deck, op.to, label, "to");
        const [slide] = deck.slides.splice(from, 1);
        deck.slides.splice(to, 0, slide!);
        break;
      }
      case "set_theme":
        applyTheme(deck, op, label);
        touchedAll = true;
        break;
      case "replace":
        replaceAcrossDeck(deck, op, label);
        touchedAll = true;
        break;
      case "design":
        applyDesign(deck, op, label);
        touchedAll = true;
        break;
      default:
        throw new AuthoringError(
          `${label}: unknown operation. Use add_slide, update_slide, delete_slide, move_slide, set_theme, replace or design.`,
        );
    }
  });
  if (!deck.slides.length) throw new AuthoringError("A presentation needs at least one slide.");
  for (const slide of deck.slides) if (touchedAll || touched.has(slide.id)) settleSlideText(slide);
  return ensurePresentationReadingOrders(deck);
}

/** A whole new deck from slide specs. */
export function presentationFromSpec(spec: PresentationSpec, ids: IdFactory = defaultIdFactory()) {
  if (!Array.isArray(spec?.slides) || !spec.slides.length)
    throw new AuthoringError("slides: give at least one slide.");
  const ops: PresentationEditOp[] = [
    ...(spec.theme ? [{ op: "set_theme" as const, ...spec.theme }] : []),
    ...spec.slides.map((slide) => ({ op: "add_slide" as const, ...slide })),
    ...(spec.design === "none" ? [] : [{ op: "design" as const, look: spec.design ?? "rule" }]),
  ];
  return applyPresentationEdits(null, ops, ids);
}

// ---------------------------------------------------------------- reading

function objectSummary(object: PresentationObject) {
  if (object.type === "chart") {
    const content = record(object.content);
    return `[${String(content.chartType ?? "chart")} chart${content.title ? `: ${String(content.title)}` : ""}]`;
  }
  if (object.type === "table") return `[table, ${(record(object.content).rows as unknown[] | undefined)?.length ?? 0} rows]`;
  if (object.type === "image") return `[image: ${object.altText ?? "no alt text"}]`;
  if (object.type === "embed" && record(object.content).diagram) return `[diagram: ${object.altText ?? "no description"}]`;
  return presentationObjectText(object).replace(/\n+/g, " / ");
}

/** Each slide with its layout, text, visuals and notes; used by read_artifact. */
export function presentationOutline(content: unknown, options: { max?: number; slides?: [number, number] } = {}) {
  const deck = normalizePresentationContent(content);
  const [from, to] = options.slides ?? [1, deck.slides.length];
  const lines = deck.slides.slice(from - 1, to).map((slide, offset) => {
    const title = titleOf(slide);
    const parts = slide.objects
      .filter((object) => object.id !== title?.id && !object.hidden)
      .map(objectSummary)
      .filter(Boolean);
    return [
      `${from + offset}. [${slide.layoutId ?? "free"}] ${title ? presentationObjectText(title) : "(no title)"}`,
      ...parts.map((part) => `   ${part}`),
      ...(slide.speakerNotes?.trim() ? [`   notes: ${slide.speakerNotes.trim().replace(/\n+/g, " ")}`] : []),
    ].join("\n");
  });
  return truncate(lines.join("\n"), options.max ?? 6_000);
}

const CHARACTER_DRAWING = /[─━│┃┌┐└┘├┤┬┴┼═║╭╮╯╰]{3,}/;

/** Slides that are empty, hold placeholder copy, overflow or miss a layout role. */
const MIN_DIAGRAM_LABEL = 14;

/** How big a diagram's smallest label comes out on the slide, once SVG is scaled to its box. Null when that can't be read off the code. */
function diagramLabelSize(object: PresentationSlide["objects"][number]) {
  const code = (record(object.content).diagram as { code?: unknown } | undefined)?.code;
  if (typeof code !== "string") return null;
  const viewBox = /viewBox\s*=\s*["'][\d.+-]+[\s,]+[\d.+-]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(code);
  const sizes = [...code.matchAll(/font-size\s*[=:]\s*["']?\s*([\d.]+)/gi)].map((match) => Number(match[1]));
  const drawnWidth = Number(viewBox?.[1]);
  const drawnHeight = Number(viewBox?.[2]);
  if (!drawnWidth || !drawnHeight || !sizes.length || !object.width || !object.height) return null;
  // The drawing keeps its proportions, so the tighter side of the box sets the scale.
  const scale = Math.min(object.width / drawnWidth, object.height / drawnHeight);
  return Math.min(...sizes) * scale;
}

/** What is wrong with one slide, in the model's words. */
function slideProblems(slide: PresentationSlide, index: number) {
  const visible = slide.objects.filter((object) => !object.hidden);
  const label = `Slide ${index + 1}`;
  if (!visible.length) return [`${label} is empty`];
  const problems: string[] = [];
  for (const object of visible) {
    const value = presentationObjectText(object).trim();
    const placeholder =
      object.type === "text"
        ? isPlaceholder(value)
        : object.type === "shape" && (value ? isPlaceholder(value) : slide.layoutId === "three-ideas");
    if (placeholder)
      problems.push(`${label} has an empty or placeholder ${object.type === "text" ? "text box" : "shape"}`);
    else if (object.type === "text" && estimateTextOverflow(object))
      problems.push(`${label}: "${truncate(presentationObjectText(object), 40)}" overflows its box; shorten it or split the slide`);
    else if (CHARACTER_DRAWING.test(value))
      problems.push(`${label}: a diagram typed in characters does not read on a slide; say it in words, a table or a chart`);
    const smallest = object.type === "embed" ? diagramLabelSize(object) : null;
    if (smallest !== null && smallest < MIN_DIAGRAM_LABEL)
      problems.push(`${label}: the diagram's smallest label shows at about ${Math.round(smallest)} on the slide, too small to read. Use bigger labels and fewer words, or leave out body so the diagram gets the whole slide`);
  }
  for (const issue of presentationLayoutRoleIssues(slide)) problems.push(`${label}: ${issue}`);
  return problems;
}

export function presentationProblems(content: unknown) {
  return normalizePresentationContent(content).slides.flatMap(slideProblems);
}

export function presentationReadback(content: unknown, previous?: unknown) {
  const deck = normalizePresentationContent(content);
  const before = previous ? normalizePresentationContent(previous) : null;
  const priorIds = new Map(before?.slides.map((slide) => [slide.id, JSON.stringify(slide)]) ?? []);
  const lines = [`${deck.slides.length} slides.`];
  const problems = presentationProblems(deck);
  if (problems.length) lines.push(`Problems: ${problems.join("; ")}.`);
  if (before) {
    const changed = deck.slides
      .map((slide, index) => ({ slide, index }))
      .filter(({ slide }) => priorIds.get(slide.id) !== JSON.stringify(slide));
    const removed = before.slides.length - deck.slides.filter((slide) => priorIds.has(slide.id)).length;
    lines.push(
      changed.length
        ? `Changed or new slides:\n${changed
            .map(({ index }) => presentationOutline(deck, { slides: [index + 1, index + 1], max: 600 }))
            .join("\n")}`
        : "No slide content changed.",
    );
    if (removed > 0) lines.push(`${removed} slide${removed === 1 ? "" : "s"} removed.`);
  } else lines.push(presentationOutline(deck, { max: 8_000 }));
  return lines.join("\n");
}
