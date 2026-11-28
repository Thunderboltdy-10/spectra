import { canonical, mergeRegions } from "../regions";

/*
 * Google Slides as slides of objects (docs/connectors/README.md "Google
 * Slides"). Slides pair by id (Spectra's ids become Google's object ids), so
 * no alignment is needed. A slide's existence and place merge like blocks;
 * inside it, objects merge by id and, when both sides touched one object,
 * field group by field group: a box moved in Spectra and retyped in Slides
 * keeps both. What only one side can hold stays on that side: Spectra's
 * charts, embeds and its own images; Google's videos, groups and word art
 * show in Spectra as locked placeholders that can still be moved or removed.
 */

export type Run = {
  text: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean;
  fontFamily?: string; fontSizePt?: number; color?: string; link?: string; slide?: string;
};
export type Para = { runs: Run[]; alignment?: "center" | "right" | "justify"; bullet?: "bullet" | "numbered"; level?: number };

export type ObjectKind = "text" | "shape" | "line" | "image" | "table" | "other";
export type SlideObject = {
  id: string; kind: ObjectKind;
  x: number; y: number; w: number; h: number; rotation: number;
  paragraphs?: Para[];
  /** Google's shape type, kept even when Spectra draws the nearest one it has. */
  shape?: string;
  fill?: string; stroke?: string; strokeWidth?: number;
  alt?: string;
  rows?: string[][];
  /** Google-only objects: what the placeholder says, and the image behind it. */
  label?: string; url?: string;
  readOnly?: boolean;
  /** "title" for a slide's title placeholder; names new slides in Spectra. */
  role?: string;
};
export type SlideState = { id: string; notes?: string; background?: string; skipped?: boolean; objects: SlideObject[] };
export type SlidesBase = { version: 1; kind: "slides"; title: string; page: { width: number; height: number }; slides: SlideState[] };

// ------------------------------------------------------------- shared bits

const EMU_PER_PT = 12_700;
export const DEFAULT_PAGE = { width: 9_144_000, height: 5_143_500 };
const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
export const normalRotation = (degrees: number) => {
  let value = round(((degrees % 360) + 360) % 360, 2);
  if (value > 180) value = round(value - 360, 2);
  return value === -0 ? 0 : value;
};

type GColor = { red?: number; green?: number; blue?: number };
const channel = (value: number | undefined) => Math.round(clamp(value ?? 0, 0, 1) * 255).toString(16).padStart(2, "0");
const hexOf = (color: GColor | undefined) => (color ? `#${channel(color.red)}${channel(color.green)}${channel(color.blue)}` : undefined);
const isHex = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
function rgb(hex: string) {
  return { red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 };
}

/** Google object ids: 5–50 characters, starting with a letter, digit or underscore. */
export const validObjectId = (id: string) => /^[a-zA-Z0-9_][a-zA-Z0-9_:-]{4,49}$/.test(id);
export function googleIdFor(id: string, taken: Set<string>) {
  if (validObjectId(id) && !taken.has(id)) return id;
  let hash = 2166136261;
  for (const letter of id) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619) >>> 0;
  for (let extra = 0; ; extra += 1) {
    const candidate = `sp${hash.toString(36)}${extra ? `_${extra}` : ""}`.padEnd(5, "0");
    if (!taken.has(candidate)) return candidate;
  }
}

/** Google's shape types and the nearest shape Spectra draws. */
const TO_SPECTRA: Record<string, string> = {
  RECTANGLE: "rectangle", ROUND_RECTANGLE: "rounded-rectangle", ELLIPSE: "ellipse", TRIANGLE: "triangle", DIAMOND: "diamond",
  RIGHT_ARROW: "arrow-right", CHEVRON: "chevron", WEDGE_RECTANGLE_CALLOUT: "callout", FLOW_CHART_TERMINATOR: "pill",
};
const TO_GOOGLE: Record<string, string> = Object.fromEntries(Object.entries(TO_SPECTRA).map(([google, spectra]) => [spectra, google]));
export const spectraShape = (google: string | undefined) => TO_SPECTRA[google ?? ""] ?? "rectangle";

// ------------------------------------------------------------ Google read

type Dimension = { magnitude?: number; unit?: string };
type GTextStyle = {
  bold?: boolean; italic?: boolean; underline?: boolean; strikethrough?: boolean; fontFamily?: string;
  fontSize?: Dimension; foregroundColor?: { opaqueColor?: { rgbColor?: GColor } };
  link?: { url?: string; pageObjectId?: string };
};
type GText = {
  textElements?: Array<{
    startIndex?: number; endIndex?: number;
    paragraphMarker?: { style?: { alignment?: string }; bullet?: { listId?: string; nestingLevel?: number; glyph?: string } };
    textRun?: { content?: string; style?: GTextStyle };
    autoText?: { content?: string; style?: GTextStyle };
  }>;
};
type GFill = { propertyState?: string; solidFill?: { color?: { rgbColor?: GColor } } };
export type GElement = {
  objectId: string;
  size?: { width?: Dimension; height?: Dimension };
  transform?: { scaleX?: number; scaleY?: number; shearX?: number; shearY?: number; translateX?: number; translateY?: number; unit?: string };
  title?: string; description?: string;
  shape?: { shapeType?: string; text?: GText; placeholder?: { type?: string };
    shapeProperties?: { shapeBackgroundFill?: GFill; outline?: { outlineFill?: GFill; weight?: Dimension; propertyState?: string } } };
  image?: { contentUrl?: string };
  table?: { rows?: number; columns?: number; tableRows?: Array<{ tableCells?: Array<{ text?: GText }> }> };
  line?: { lineCategory?: string; lineProperties?: { lineFill?: GFill; weight?: Dimension } };
  sheetsChart?: { contentUrl?: string };
  video?: unknown; elementGroup?: unknown; wordArt?: { renderedText?: string };
};
export type GPage = {
  objectId: string;
  pageElements?: GElement[];
  slideProperties?: { isSkipped?: boolean; notesPage?: { notesProperties?: { speakerNotesObjectId?: string }; pageElements?: GElement[] } };
  pageProperties?: { pageBackgroundFill?: GFill };
};
export type GPresentation = {
  presentationId: string; title?: string; revisionId?: string;
  pageSize?: { width?: Dimension; height?: Dimension };
  slides?: GPage[];
};

const emu = (value: Dimension | undefined) => (value?.magnitude ?? 0) * (value?.unit === "PT" ? EMU_PER_PT : 1);
const fillHex = (fill: GFill | undefined) =>
  fill?.propertyState === "NOT_RENDERED" ? "transparent" : hexOf(fill?.solidFill?.color?.rgbColor);

/** Box and turn of an element, in Spectra's 0–1000 units, from Google's affine transform. */
export function geometryOf(element: GElement, scale: number) {
  const t = element.transform ?? {};
  const toEmu = t.unit === "PT" ? EMU_PER_PT : 1;
  const w0 = emu(element.size?.width);
  const h0 = emu(element.size?.height);
  const sx = t.scaleX ?? 1, sy = t.scaleY ?? 1, kx = t.shearX ?? 0, ky = t.shearY ?? 0;
  const width = w0 * Math.hypot(sx, ky);
  const height = h0 * Math.hypot(kx, sy);
  const cx = (t.translateX ?? 0) * toEmu + sx * w0 / 2 + kx * h0 / 2;
  const cy = (t.translateY ?? 0) * toEmu + ky * w0 / 2 + sy * h0 / 2;
  return {
    x: round((cx - width / 2) * scale), y: round((cy - height / 2) * scale),
    w: round(width * scale), h: round(height * scale),
    rotation: normalRotation((Math.atan2(ky, sx) * 180) / Math.PI),
  };
}

/** The transform that puts an element of intrinsic size (w0, h0) EMU at a Spectra box. */
export function transformFor(object: Pick<SlideObject, "x" | "y" | "w" | "h" | "rotation">, scale: number, w0: number, h0: number) {
  const W = object.w / scale, H = object.h / scale;
  const cx = object.x / scale + W / 2, cy = object.y / scale + H / 2;
  const sw = w0 > 0 ? W / w0 : 1, sh = h0 > 0 ? H / h0 : 1;
  const angle = (object.rotation * Math.PI) / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const scaleX = sw * cos, shearY = sw * sin, shearX = -sh * sin, scaleY = sh * cos;
  return {
    scaleX: round(scaleX, 6), scaleY: round(scaleY, 6), shearX: round(shearX, 6), shearY: round(shearY, 6),
    translateX: Math.round(cx - (scaleX * w0 / 2 + shearX * h0 / 2)), translateY: Math.round(cy - (shearY * w0 / 2 + scaleY * h0 / 2)),
    unit: "EMU",
  };
}

function runOf(text: string, style: GTextStyle | undefined): Run {
  const run: Run = { text };
  if (style?.bold) run.bold = true;
  if (style?.italic) run.italic = true;
  if (style?.underline) run.underline = true;
  if (style?.strikethrough) run.strike = true;
  if (style?.fontFamily) run.fontFamily = style.fontFamily;
  if (style?.fontSize?.magnitude) run.fontSizePt = round(emu(style.fontSize) / EMU_PER_PT, 1);
  const color = hexOf(style?.foregroundColor?.opaqueColor?.rgbColor);
  if (color && color !== "#000000") run.color = color;
  if (style?.link?.url) run.link = style.link.url;
  else if (style?.link?.pageObjectId) run.slide = style.link.pageObjectId;
  return run;
}

const sameLook = (left: Run, right: Run) => canonical({ ...left, text: "" }) === canonical({ ...right, text: "" });
export function joinRuns(runs: Run[]) {
  const out: Run[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = out[out.length - 1];
    if (last && sameLook(last, run)) out[out.length - 1] = { ...last, text: last.text + run.text };
    else out.push({ ...run });
  }
  return out;
}

const ALIGN: Record<string, Para["alignment"]> = { CENTER: "center", END: "right", JUSTIFIED: "justify" };

/** Paragraphs of a Google text body. Soft line breaks stay inside their paragraph as "\n". */
export function readText(text: GText | undefined, plain = false): Para[] {
  const paragraphs: Para[] = [];
  let current: Para | undefined;
  for (const element of text?.textElements ?? []) {
    if (element.paragraphMarker) {
      current = { runs: [] };
      const align = element.paragraphMarker.style?.alignment;
      if (!plain && align && ALIGN[align]) current.alignment = ALIGN[align];
      const bullet = element.paragraphMarker.bullet;
      if (!plain && bullet) {
        current.bullet = /^\(?[0-9a-zA-Z]{1,4}[.)]/.test(bullet.glyph ?? "") ? "numbered" : "bullet";
        if (bullet.nestingLevel) current.level = bullet.nestingLevel;
      }
      paragraphs.push(current);
      continue;
    }
    const piece = element.textRun ?? element.autoText;
    if (!piece?.content) continue;
    current ??= (paragraphs.push({ runs: [] }), paragraphs[paragraphs.length - 1]!);
    const content = piece.content.replace(/\n$/, "").replace(/\u000b/g, "\n");
    if (content) current.runs.push(plain ? { text: content } : runOf(content, piece.style));
  }
  return paragraphs.map((paragraph) => ({ ...paragraph, runs: joinRuns(paragraph.runs) }));
}

export const paragraphsText = (paragraphs: Para[] | undefined) =>
  (paragraphs ?? []).map((paragraph) => paragraph.runs.map((run) => run.text).join("")).join("\n");

/** What a write needs to know about an element as Google holds it now. */
export type ElementFacts = {
  pageId: string; w0: number; h0: number; text: string; bullets: boolean;
  rows?: number; columns?: number; cells?: string[][]; kind: ObjectKind;
};
export type SlidesRead = {
  revisionId?: string; title: string; page: { width: number; height: number };
  slides: SlideState[]; facts: Map<string, ElementFacts>; notesIds: Map<string, { id: string; text: string }>;
};

function objectOf(element: GElement, pageId: string, scale: number, mediaUrl: (objectId: string) => string) {
  const geometry = geometryOf(element, scale);
  const facts: ElementFacts = { pageId, w0: emu(element.size?.width), h0: emu(element.size?.height), text: "", bullets: false, kind: "other" };
  const base = { id: element.objectId, ...geometry, ...(element.description ? { alt: element.description } : {}) };
  let object: SlideObject;
  if (element.shape) {
    const type = element.shape.shapeType ?? "TEXT_BOX";
    const isText = type === "TEXT_BOX";
    const paragraphs = readText(element.shape.text, !isText);
    facts.text = paragraphsText(readText(element.shape.text, true));
    facts.bullets = (element.shape.text?.textElements ?? []).some((entry) => entry.paragraphMarker?.bullet);
    const props = element.shape.shapeProperties;
    const placeholder = element.shape.placeholder?.type;
    object = {
      ...base, kind: isText ? "text" : "shape",
      ...(paragraphs.some((paragraph) => paragraph.runs.length || paragraph.bullet) ? { paragraphs } : {}),
      ...(isText ? {} : { shape: type }),
      ...(!isText && fillHex(props?.shapeBackgroundFill) ? { fill: fillHex(props?.shapeBackgroundFill) } : {}),
      ...(!isText && props?.outline?.propertyState !== "NOT_RENDERED" && hexOf(props?.outline?.outlineFill?.solidFill?.color?.rgbColor)
        ? { stroke: hexOf(props?.outline?.outlineFill?.solidFill?.color?.rgbColor) } : {}),
      ...(!isText && props?.outline?.weight?.magnitude ? { strokeWidth: round(emu(props.outline.weight) / EMU_PER_PT, 1) } : {}),
      ...(placeholder === "TITLE" || placeholder === "CENTERED_TITLE" ? { role: "title" } : {}),
    };
  } else if (element.line) {
    const color = hexOf(element.line.lineProperties?.lineFill?.solidFill?.color?.rgbColor);
    object = { ...base, kind: "line", ...(color ? { stroke: color } : {}),
      ...(element.line.lineProperties?.weight?.magnitude ? { strokeWidth: round(emu(element.line.lineProperties.weight) / EMU_PER_PT, 1) } : {}) };
    // Lines bend and carry arrowheads Spectra can't draw: only their box travels.
    if (element.line.lineCategory && element.line.lineCategory !== "STRAIGHT") object = { ...object, kind: "other", label: "Line", readOnly: true };
  } else if (element.table) {
    const cells = (element.table.tableRows ?? []).map((row) => (row.tableCells ?? []).map((cell) => paragraphsText(readText(cell.text, true))));
    facts.rows = element.table.rows ?? cells.length;
    facts.columns = element.table.columns ?? cells[0]?.length ?? 0;
    facts.cells = cells;
    object = { ...base, kind: "table", rows: cells };
  } else if (element.image || element.sheetsChart) {
    object = { ...base, kind: "image", url: mediaUrl(`${pageId}/${element.objectId}`), readOnly: true,
      label: element.sheetsChart ? "Chart from Google Sheets" : "Image" };
  } else {
    const label = element.video ? "Video" : element.elementGroup ? "Group" : element.wordArt ? element.wordArt.renderedText || "Word art" : "Google Slides object";
    object = { ...base, kind: "other", label: label.slice(0, 200), readOnly: true };
  }
  facts.kind = object.kind;
  return { object, facts };
}

export function readPresentation(presentation: GPresentation, mediaUrl: (objectId: string) => string): SlidesRead {
  const page = {
    width: emu(presentation.pageSize?.width) || DEFAULT_PAGE.width,
    height: emu(presentation.pageSize?.height) || DEFAULT_PAGE.height,
  };
  const scale = 1_000 / page.width;
  const facts = new Map<string, ElementFacts>();
  const notesIds = new Map<string, { id: string; text: string }>();
  const slides = (presentation.slides ?? []).map((slide): SlideState => {
    const objects = (slide.pageElements ?? []).map((element) => {
      const read = objectOf(element, slide.objectId, scale, mediaUrl);
      facts.set(element.objectId, read.facts);
      return read.object;
    });
    const notesPage = slide.slideProperties?.notesPage;
    const notesId = notesPage?.notesProperties?.speakerNotesObjectId;
    const notesShape = notesPage?.pageElements?.find((element) => element.objectId === notesId);
    const notes = notesShape ? paragraphsText(readText(notesShape.shape?.text, true)) : "";
    if (notesId) notesIds.set(slide.objectId, { id: notesId, text: notes });
    const background = fillHex(slide.pageProperties?.pageBackgroundFill);
    return {
      id: slide.objectId,
      ...(notes ? { notes } : {}),
      ...(background && background !== "transparent" ? { background } : {}),
      ...(slide.slideProperties?.isSkipped ? { skipped: true } : {}),
      objects,
    };
  });
  return { revisionId: presentation.revisionId, title: presentation.title ?? "", page, slides, facts, notesIds };
}

// ----------------------------------------------------- Spectra ⇄ states

type SpectraRun = { text: string; fontFamily?: string; fontSizePt?: number; bold?: boolean; italic?: boolean; underline?: boolean;
  strike?: boolean; color?: string; hyperlink?: string | { kind: "external"; url: string } | { kind: "slide"; slideId: string };
  code?: boolean; math?: boolean };
type SpectraParagraph = { runs: SpectraRun[]; alignment?: string; level?: number; bullet?: string; checked?: boolean; block?: string; tone?: string };
export type SpectraObject = {
  id: string; type: string; x: number; y: number; width: number; height: number; rotation: number;
  content: unknown; style?: Record<string, unknown>; altText?: string; locked?: boolean; [key: string]: unknown;
};
export type SpectraSlide = { id: string; title: string; speakerNotes?: string; objects: SpectraObject[]; background?: string;
  hidden?: boolean; [key: string]: unknown };

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

function spectraParagraphs(object: SpectraObject): SpectraParagraph[] {
  const content = record(object.content);
  if (Array.isArray(content.paragraphs) && content.paragraphs.length)
    return (content.paragraphs as SpectraParagraph[]).filter((paragraph) => Array.isArray(paragraph?.runs));
  const text = typeof object.content === "string" ? object.content : typeof content.text === "string" ? content.text : "";
  return text.split(/\r?\n/).map((line) => ({ runs: [{ text: line }] }));
}

const bold = (style: Record<string, unknown>) => style.fontWeight === "bold" || Number(style.fontWeight) >= 600 || undefined;

/** A Spectra paragraph as Google can hold it: Spectra's own marks dropped, the box's look applied to each run. */
function toPara(paragraph: SpectraParagraph, style: Record<string, unknown>): Para {
  const runs = joinRuns(paragraph.runs.map((run) => {
    const out: Run = { text: run.text };
    if (run.bold ?? bold(style)) out.bold = true;
    if (run.italic ?? style.fontStyle === "italic") out.italic = true;
    if (run.underline) out.underline = true;
    if (run.strike) out.strike = true;
    const family = run.fontFamily ?? (typeof style.fontFamily === "string" ? style.fontFamily : undefined);
    if (family) out.fontFamily = family;
    const size = run.fontSizePt ?? (typeof style.fontSize === "number" ? style.fontSize : undefined);
    if (size) out.fontSizePt = round(size, 1);
    const color = run.color ?? (typeof style.color === "string" ? style.color : undefined);
    if (isHex(color) && color.toLowerCase() !== "#000000") out.color = color.toLowerCase();
    const link = run.hyperlink;
    if (typeof link === "string" && link) out.link = link;
    else if (link && typeof link === "object" && link.kind === "external") out.link = link.url;
    else if (link && typeof link === "object" && link.kind === "slide") out.slide = link.slideId;
    return out;
  }));
  const alignment = paragraph.alignment ?? style.align;
  const bullet = paragraph.bullet === "bullet" || paragraph.bullet === "numbered" ? paragraph.bullet : undefined;
  return {
    runs,
    ...(alignment === "center" || alignment === "right" || alignment === "justify" ? { alignment } : {}),
    ...(bullet ? { bullet } : {}),
    ...(bullet && paragraph.level ? { level: Math.min(8, paragraph.level) } : {}),
  };
}

/** Spectra's box as Spectra can hold it: in the canvas, at least one unit wide. */
export function spectraGeometry(object: Pick<SlideObject, "x" | "y" | "w" | "h" | "rotation">) {
  return {
    x: round(clamp(object.x, 0, 1_000)), y: round(clamp(object.y, 0, 750)),
    width: round(clamp(object.w, 1, 1_000)), height: round(clamp(object.h, 1, 750)), rotation: normalRotation(object.rotation),
  };
}

function geometryFrom(object: SpectraObject, before: SlideObject | undefined) {
  const mine = { x: round(object.x), y: round(object.y), width: round(object.width), height: round(object.height), rotation: normalRotation(object.rotation) };
  // Spectra clamps what hangs off the slide; unmoved, Google keeps its own box.
  if (before && canonical(spectraGeometry(before)) === canonical(mine))
    return { x: before.x, y: before.y, w: before.w, h: before.h, rotation: before.rotation };
  return { x: mine.x, y: mine.y, w: mine.width, h: mine.height, rotation: mine.rotation };
}

const tableText = (cell: unknown) =>
  typeof cell === "string" || typeof cell === "number" ? String(cell) : typeof record(cell).text === "string" ? (record(cell).text as string) : "";

/** One Spectra object as both sides can hold it, or null when it is Spectra's alone. */
export function objectFromSpectra(object: SpectraObject, before: SlideObject | undefined): SlideObject | null {
  const style = record(object.style);
  const geometry = geometryFrom(object, before);
  const keep = before ? { ...(before.role ? { role: before.role } : {}) } : {};
  const alt = object.altText ? { alt: object.altText } : {};
  if (before?.readOnly) return { ...before, ...geometry, ...alt };
  if (object.type === "text") {
    const paragraphs = spectraParagraphs(object).map((paragraph) => toPara(paragraph, style));
    return { id: object.id, kind: "text", ...geometry, ...alt, ...keep,
      ...(paragraphs.some((paragraph) => paragraph.runs.length || paragraph.bullet) ? { paragraphs } : {}) };
  }
  if (object.type === "shape") {
    const content = record(object.content);
    const name = String(style.shape ?? content.shape ?? "rounded-rectangle");
    const stroke = isHex(style.stroke) ? style.stroke.toLowerCase() : before ? before.stroke : "#82b79b";
    const strokeWidth = typeof style.strokeWidth === "number" ? style.strokeWidth : before ? before.strokeWidth : 1;
    if (name === "line")
      return { id: object.id, kind: "line", ...geometry, ...alt, ...keep, ...(stroke ? { stroke } : {}), ...(strokeWidth ? { strokeWidth } : {}) };
    const shape = before?.shape && spectraShape(before.shape) === name ? before.shape : TO_GOOGLE[name] ?? "RECTANGLE";
    const fill = style.fill === "transparent" ? "transparent" : isHex(style.fill) ? style.fill.toLowerCase() : before ? before.fill : "#dfeee4";
    const text = typeof object.content === "string" ? object.content : typeof content.text === "string" ? content.text : "";
    return {
      id: object.id, kind: "shape", ...geometry, ...alt, ...keep, shape,
      ...(text ? { paragraphs: text.split(/\r?\n/).map((line) => ({ runs: line ? [{ text: line }] : [] })) } : {}),
      ...(fill ? { fill } : {}), ...(stroke ? { stroke } : {}), ...(strokeWidth ? { strokeWidth } : {}),
    };
  }
  if (object.type === "table") {
    const rows = record(object.content).rows;
    if (!Array.isArray(rows) || !rows.length) return null;
    return { id: object.id, kind: "table", ...geometry, ...alt, ...keep,
      rows: rows.map((row) => (Array.isArray(row) ? row.map(tableText) : [])) };
  }
  return null;
}

export function slidesFromSpectra(content: Record<string, unknown>, base: SlidesBase | null): SlideState[] {
  const baseSlides = new Map((base?.slides ?? []).map((slide) => [slide.id, slide]));
  return ((content.slides as SpectraSlide[] | undefined) ?? []).map((slide) => {
    const before = baseSlides.get(slide.id);
    const beforeObjects = new Map((before?.objects ?? []).map((object) => [object.id, object]));
    const objects = slide.objects.flatMap((object) => objectFromSpectra(object, beforeObjects.get(object.id)) ?? []);
    const background = isHex(slide.background) ? slide.background.toLowerCase() : before?.background;
    return {
      id: slide.id,
      ...(slide.speakerNotes?.trim() ? { notes: slide.speakerNotes.replace(/\r\n/g, "\n").replace(/\n+$/, "") } : {}),
      ...(background ? { background } : {}),
      ...(slide.hidden ? { skipped: true } : {}),
      objects,
    };
  });
}

// ----------------------------------------------------------------- merge

type Field = keyof SlideObject;
const GROUPS: Field[][] = [["x", "y", "w", "h", "rotation"], ["paragraphs", "rows", "label"], ["kind", "shape", "fill", "stroke", "strokeWidth"], ["alt"], ["url", "readOnly", "role"]];
const pick = (object: SlideObject | undefined, fields: Field[]) => canonical(Object.fromEntries(fields.map((field) => [field, object?.[field]])));

function mergeObject(base: SlideObject, local: SlideObject, remote: SlideObject) {
  const out: Record<string, unknown> = { id: remote.id };
  let conflict = false;
  for (const fields of GROUPS) {
    const b = pick(base, fields), l = pick(local, fields), r = pick(remote, fields);
    const from = l === r || l === b ? remote : r === b ? local : ((conflict = true), remote);
    for (const field of fields) if (from[field] !== undefined) out[field] = from[field];
  }
  return { object: out as SlideObject, conflict };
}

function mergeObjects(base: SlideObject[], local: SlideObject[], remote: SlideObject[]) {
  const merged = mergeRegions(base, local, remote);
  const B = new Map(base.map((object) => [object.id, object]));
  const L = new Map(local.map((object) => [object.id, object]));
  const R = new Map(remote.map((object) => [object.id, object]));
  let conflicts = 0;
  const objects = merged.regions.map((object) => {
    const b = B.get(object.id), l = L.get(object.id), r = R.get(object.id);
    if (!merged.conflicts.includes(object.id)) return object;
    if (!b || !l || !r) return (conflicts += 1), object;
    const field = mergeObject(b, l, r);
    if (field.conflict) conflicts += 1;
    return field.object;
  });
  return { objects, conflicts, localChanged: merged.localChanged, remoteChanged: merged.remoteChanged };
}

function threeWay<T>(base: T, local: T, remote: T) {
  const b = canonical(base ?? null), l = canonical(local ?? null), r = canonical(remote ?? null);
  if (l === r || l === b) return { value: remote, conflict: false };
  if (r === b) return { value: local, conflict: false };
  return { value: remote, conflict: true };
}

export function mergeSlides(base: SlideState[], local: SlideState[], remote: SlideState[]) {
  const wrap = (slides: SlideState[]) => slides.map((slide) => ({ id: slide.id, h: canonical(slide) }));
  const order = mergeRegions(wrap(base), wrap(local), wrap(remote));
  const B = new Map(base.map((slide) => [slide.id, slide]));
  const L = new Map(local.map((slide) => [slide.id, slide]));
  const R = new Map(remote.map((slide) => [slide.id, slide]));
  let conflicts = 0;
  let localChanged = order.localChanged;
  let remoteChanged = order.remoteChanged;
  const slides = order.regions.map(({ id }) => {
    const b = B.get(id), l = L.get(id), r = R.get(id);
    if (!l || !r) {
      if (b) conflicts += 1; // edited on one side, deleted on the other: the edit stays
      return (l ?? r)!;
    }
    const objects = mergeObjects(b?.objects ?? [], l.objects, r.objects);
    conflicts += objects.conflicts;
    localChanged ||= objects.localChanged;
    remoteChanged ||= objects.remoteChanged;
    const notes = threeWay(b?.notes, l.notes, r.notes);
    const background = threeWay(b?.background, l.background, r.background);
    const skipped = threeWay(b?.skipped, l.skipped, r.skipped);
    conflicts += [notes, background, skipped].filter((field) => field.conflict).length;
    return {
      id,
      ...(notes.value ? { notes: notes.value } : {}),
      ...(background.value ? { background: background.value } : {}),
      ...(skipped.value ? { skipped: true } : {}),
      objects: objects.objects,
    };
  });
  return { slides, conflicts, localChanged, remoteChanged };
}

// ------------------------------------------------------------ to Spectra

function spectraRuns(runs: Run[]): SpectraRun[] {
  return runs.map((run) => ({
    text: run.text,
    ...(run.fontFamily ? { fontFamily: run.fontFamily } : {}),
    ...(run.fontSizePt ? { fontSizePt: run.fontSizePt } : {}),
    ...(run.bold ? { bold: true } : {}),
    ...(run.italic ? { italic: true } : {}),
    ...(run.underline ? { underline: true } : {}),
    ...(run.strike ? { strike: true } : {}),
    ...(run.color ? { color: run.color } : {}),
    ...(run.link ? { hyperlink: { kind: "external" as const, url: run.link } } : run.slide ? { hyperlink: { kind: "slide" as const, slideId: run.slide } } : {}),
  }));
}

/** Spectra's paragraphs for merged ones; a paragraph whose text and look didn't change keeps Spectra's own marks. */
function spectraParas(paragraphs: Para[], mine: SpectraObject | undefined): SpectraParagraph[] {
  const own = mine?.type === "text" ? spectraParagraphs(mine) : [];
  const style = record(mine?.style);
  return paragraphs.map((paragraph, index) => {
    const before = own[index];
    if (before && canonical(toPara(before, style)) === canonical(paragraph)) return before;
    return {
      runs: spectraRuns(paragraph.runs),
      ...(paragraph.alignment ? { alignment: paragraph.alignment } : {}),
      ...(paragraph.bullet ? { bullet: paragraph.bullet } : {}),
      ...(paragraph.level ? { level: paragraph.level } : {}),
    };
  });
}

function spectraObject(object: SlideObject, mine: SpectraObject | undefined, before: SlideObject | undefined): SpectraObject {
  if (mine && canonical(objectFromSpectra(mine, before)) === canonical(object)) return mine;
  const sameType = (type: string) => (mine?.type === type ? mine : undefined);
  const geometry = spectraGeometry(object);
  const common = { id: object.id, ...geometry, ...(object.alt ? { altText: object.alt } : {}) };
  const { altText: _alt, ...rest } = mine ?? ({} as Partial<SpectraObject>);
  switch (object.kind) {
    case "text": {
      const own = sameType("text");
      const paragraphs = spectraParas(object.paragraphs ?? [], own);
      return { ...(own ? rest : {}), ...common, type: "text",
        content: { ...record(own?.content), text: paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join("")).join("\n"), paragraphs },
        ...(own?.style ? { style: own.style } : {}) } as SpectraObject;
    }
    case "shape":
    case "line": {
      const own = sameType("shape");
      const name = object.kind === "line" ? "line" : spectraShape(object.shape);
      const style: Record<string, unknown> = { ...record(own?.style), shape: name };
      for (const key of ["fill", "stroke", "strokeWidth"] as const) {
        if (object[key] !== undefined) style[key] = object[key];
        else delete style[key];
      }
      return { ...(own ? rest : {}), ...common, type: "shape",
        content: { ...record(own?.content), shape: name, text: paragraphsText(object.paragraphs) }, style } as SpectraObject;
    }
    case "table": {
      const own = sameType("table");
      const ownRows = Array.isArray(record(own?.content).rows) ? (record(own?.content).rows as unknown[][]) : [];
      const rows = (object.rows ?? []).map((row, r) => row.map((text, c) => {
        const cell = ownRows[r]?.[c];
        if (tableText(cell) === text && cell !== undefined) return cell;
        const { paragraphs: _p, ...cellRest } = record(cell);
        return Object.keys(cellRest).length ? { ...cellRest, text } : text;
      }));
      return { ...(own ? rest : {}), ...common, type: "table", content: { ...record(own?.content), rows },
        ...(own?.style ? { style: own.style } : {}) } as SpectraObject;
    }
    case "image": {
      const own = sameType("image");
      return { ...(own ? rest : {}), ...common, type: "image", content: { remoteUrl: object.url, label: object.label },
        style: { fit: "fill", ...record(own?.style) } } as SpectraObject;
    }
    default:
      return { ...common, type: "shape", locked: true,
        content: { shape: "rectangle", text: object.label ?? "Google Slides object" },
        // eslint-disable-next-line spectra/no-raw-hex-in-styles -- slide content stores portable colours, not UI styles
        style: { shape: "rectangle", fill: "transparent", stroke: "#9aa3ad", strokeWidth: 1, fontSize: 14, color: "#5f6873" } };
  }
}

/** Spectra's deck with the merged slides in it; Spectra's own objects and slide settings kept. */
export function spectraDeck(content: Record<string, unknown>, merged: SlideState[], base: SlidesBase | null, page: { width: number; height: number }) {
  const mine = new Map(((content.slides as SpectraSlide[] | undefined) ?? []).map((slide) => [slide.id, slide]));
  const baseSlides = new Map((base?.slides ?? []).map((slide) => [slide.id, slide]));
  const slides = merged.map((state, index): SpectraSlide => {
    const own = mine.get(state.id);
    const before = new Map((baseSlides.get(state.id)?.objects ?? []).map((object) => [object.id, object]));
    const ownObjects = new Map((own?.objects ?? []).map((object) => [object.id, object]));
    const objects = state.objects.map((object) => spectraObject(object, ownObjects.get(object.id), before.get(object.id)));
    // Spectra's own objects go back after the object they followed.
    const placed = new Set(objects.map((object) => object.id));
    (own?.objects ?? []).forEach((object, at) => {
      if (placed.has(object.id) || objectFromSpectra(object, before.get(object.id))) return;
      const previous = (own?.objects ?? []).slice(0, at).reverse().find((other) => placed.has(other.id));
      objects.splice(previous ? objects.findIndex((other) => other.id === previous.id) + 1 : 0, 0, object);
      placed.add(object.id);
    });
    const titleObject = state.objects.find((object) => object.role === "title");
    const titleText = titleObject ? paragraphsText(titleObject.paragraphs).trim().slice(0, 300) : "";
    const { speakerNotes: _notes, background: _background, hidden: _hidden, ...rest } = own ?? ({} as Partial<SpectraSlide>);
    return {
      ...rest,
      id: state.id,
      title: titleText || own?.title || `Slide ${index + 1}`,
      objects,
      ...(state.notes ? { speakerNotes: state.notes } : {}),
      ...(state.background ? { background: state.background } : own?.background && !isHex(own.background) ? { background: own.background } : {}),
      ...(state.skipped ? { hidden: true } : {}),
    } as SpectraSlide;
  });
  const settings = record(content.settings);
  const aspectRatio = Math.abs(page.height / page.width - 0.75) < 0.02 ? "4:3" : "16:9";
  return {
    ...content,
    theme: content.theme ?? { id: "google-slides" },
    slides: slides.length ? slides : [{ id: "slide-1", title: "Slide 1", objects: [] }],
    settings: { ...settings, aspectRatio },
  };
}

// ------------------------------------------------------------- to Google

type Request = Record<string, unknown>;
const TEXT_FIELDS = "bold,italic,underline,strikethrough,fontFamily,fontSize,foregroundColor,link";
const GOOGLE_ALIGN = { center: "CENTER", right: "END", justify: "JUSTIFIED" } as const;

function textStyle(run: Run) {
  return {
    ...(run.bold ? { bold: true } : {}),
    ...(run.italic ? { italic: true } : {}),
    ...(run.underline ? { underline: true } : {}),
    ...(run.strike ? { strikethrough: true } : {}),
    ...(run.fontFamily ? { fontFamily: run.fontFamily } : {}),
    ...(run.fontSizePt ? { fontSize: { magnitude: run.fontSizePt, unit: "PT" } } : {}),
    ...(isHex(run.color) ? { foregroundColor: { opaqueColor: { rgbColor: rgb(run.color) } } } : {}),
    ...(run.link ? { link: { url: run.link } } : run.slide ? { link: { pageObjectId: run.slide } } : {}),
  };
}

/** Requests that make an element's text `paragraphs`, replacing what it holds. */
export function textRequests(objectId: string, paragraphs: Para[], had: { text: string; bullets: boolean }, styled: boolean, cell?: { rowIndex: number; columnIndex: number }) {
  const requests: Request[] = [];
  const where = { objectId, ...(cell ? { cellLocation: cell } : {}) };
  if (had.bullets) requests.push({ deleteParagraphBullets: { ...where, textRange: { type: "ALL" } } });
  if (had.text) requests.push({ deleteText: { ...where, textRange: { type: "ALL" } } });
  const lines = paragraphs.map((paragraph) =>
    "\t".repeat(paragraph.bullet ? paragraph.level ?? 0 : 0) + paragraph.runs.map((run) => run.text.replace(/\n/g, "\u000b")).join(""));
  const text = lines.join("\n");
  if (!text) return requests;
  requests.push({ insertText: { ...where, insertionIndex: 0, text } });
  if (!styled) return requests;
  const bullets: Array<{ start: number; end: number; preset: string }> = [];
  let offset = 0;
  paragraphs.forEach((paragraph, index) => {
    const start = offset;
    let at = start + (paragraph.bullet ? paragraph.level ?? 0 : 0);
    for (const run of paragraph.runs) {
      const length = run.text.length;
      if (length) requests.push({ updateTextStyle: { ...where, textRange: { type: "FIXED_RANGE", startIndex: at, endIndex: at + length },
        style: textStyle(run), fields: TEXT_FIELDS } });
      at += length;
    }
    const end = start + lines[index]!.length;
    if (paragraph.alignment && end > start)
      requests.push({ updateParagraphStyle: { ...where, textRange: { type: "FIXED_RANGE", startIndex: start, endIndex: end },
        style: { alignment: GOOGLE_ALIGN[paragraph.alignment] }, fields: "alignment" } });
    if (paragraph.bullet) {
      const preset = paragraph.bullet === "numbered" ? "NUMBERED_DIGIT_ALPHA_ROMAN" : "BULLET_DISC_CIRCLE_SQUARE";
      const last = bullets[bullets.length - 1];
      if (last && last.preset === preset && last.end === start - 1) last.end = end;
      else bullets.push({ start, end, preset });
    }
    offset = end + 1;
  });
  // Last group first: each one strips its leading tabs, which moves only what follows.
  for (const group of bullets.reverse())
    requests.push({ createParagraphBullets: { ...where, textRange: { type: "FIXED_RANGE", startIndex: group.start, endIndex: Math.max(group.end, group.start + 1) },
      bulletPreset: group.preset } });
  return requests;
}

function shapeProperties(objectId: string, object: SlideObject, before: SlideObject | undefined, line = false) {
  const props: Record<string, unknown> = {};
  const fields: string[] = [];
  if (!line && object.fill !== undefined && object.fill !== before?.fill) {
    props.shapeBackgroundFill = object.fill === "transparent" ? { propertyState: "NOT_RENDERED" } : { solidFill: { color: { rgbColor: rgb(object.fill) } } };
    fields.push(object.fill === "transparent" ? "shapeBackgroundFill.propertyState" : "shapeBackgroundFill.solidFill.color");
  }
  const outline: Record<string, unknown> = {};
  if (isHex(object.stroke) && object.stroke !== before?.stroke) {
    if (line) outline.lineFill = { solidFill: { color: { rgbColor: rgb(object.stroke) } } };
    else outline.outlineFill = { solidFill: { color: { rgbColor: rgb(object.stroke) } } };
    fields.push(line ? "lineFill.solidFill.color" : "outline.outlineFill.solidFill.color");
  }
  if (object.strokeWidth && object.strokeWidth !== before?.strokeWidth) {
    outline.weight = { magnitude: object.strokeWidth, unit: "PT" };
    fields.push(line ? "weight" : "outline.weight");
  }
  if (!fields.length) return [];
  if (line) return [{ updateLineProperties: { objectId, lineProperties: outline, fields: fields.join(",") } }];
  if (Object.keys(outline).length) props.outline = outline;
  return [{ updateShapeProperties: { objectId, shapeProperties: props, fields: fields.join(",") } }];
}

function createRequests(object: SlideObject, pageId: string, scale: number): Request[] {
  const W = Math.max(1, Math.round(object.w / scale));
  const H = Math.max(object.kind === "line" ? 0 : 1, Math.round(object.h / scale));
  const elementProperties = {
    pageObjectId: pageId,
    size: { width: { magnitude: W, unit: "EMU" }, height: { magnitude: H, unit: "EMU" } },
    transform: transformFor(object, scale, W, H),
  };
  const requests: Request[] = [];
  if (object.kind === "line") requests.push({ createLine: { objectId: object.id, lineCategory: "STRAIGHT", elementProperties } });
  else if (object.kind === "table") {
    const rows = object.rows ?? [];
    const columns = Math.max(1, ...rows.map((row) => row.length));
    requests.push({ createTable: { objectId: object.id, elementProperties, rows: Math.max(1, rows.length), columns } });
    rows.forEach((row, rowIndex) => row.forEach((text, columnIndex) => {
      if (text) requests.push({ insertText: { objectId: object.id, cellLocation: { rowIndex, columnIndex }, insertionIndex: 0, text } });
    }));
  } else {
    requests.push({ createShape: { objectId: object.id, shapeType: object.kind === "text" ? "TEXT_BOX" : object.shape ?? "RECTANGLE", elementProperties } });
    requests.push(...textRequests(object.id, object.paragraphs ?? [], { text: "", bullets: false }, object.kind === "text"));
  }
  if (object.kind === "shape" || object.kind === "line") requests.push(...shapeProperties(object.id, object, undefined, object.kind === "line"));
  if (object.alt) requests.push({ updatePageElementAltText: { objectId: object.id, description: object.alt } });
  return requests;
}

const recreate = (object: SlideObject, before: SlideObject) =>
  object.kind !== before.kind || (object.kind === "shape" && object.shape !== before.shape) ||
  (object.kind === "table" && (object.rows?.length !== before.rows?.length ||
    Math.max(0, ...(object.rows ?? []).map((row) => row.length)) !== Math.max(0, ...(before.rows ?? []).map((row) => row.length))));

/**
 * The batchUpdate that makes the presentation `target`, from the presentation
 * as `read` holds it. Notes of a slide created here are written by the next
 * pass, once Google has said where they live.
 */
export function slidesRequests(read: SlidesRead, target: SlideState[]): Request[] {
  const scale = 1_000 / read.page.width;
  const requests: Request[] = [];
  const now = new Map(read.slides.map((slide) => [slide.id, slide]));
  const wanted = new Set(target.map((slide) => slide.id));
  for (const slide of read.slides) if (!wanted.has(slide.id)) requests.push({ deleteObject: { objectId: slide.id } });

  const order = read.slides.map((slide) => slide.id).filter((id) => wanted.has(id));
  target.forEach((slide, index) => {
    if (now.has(slide.id)) return;
    const at = Math.min(index, order.length);
    requests.push({ createSlide: { objectId: slide.id, insertionIndex: at, slideLayoutReference: { predefinedLayout: "BLANK" } } });
    order.splice(at, 0, slide.id);
  });
  target.forEach((slide, index) => {
    if (order[index] === slide.id) return;
    requests.push({ updateSlidesPosition: { slideObjectIds: [slide.id], insertionIndex: index } });
    order.splice(order.indexOf(slide.id), 1);
    order.splice(index, 0, slide.id);
  });

  for (const slide of target) {
    const before = now.get(slide.id);
    const beforeObjects = new Map((before?.objects ?? []).map((object) => [object.id, object]));
    const keep = new Set(slide.objects.map((object) => object.id));
    for (const object of before?.objects ?? []) if (!keep.has(object.id)) requests.push({ deleteObject: { objectId: object.id } });
    for (const object of slide.objects) {
      const was = beforeObjects.get(object.id);
      const facts = read.facts.get(object.id);
      if (!was || !facts) {
        requests.push(...createRequests(object, slide.id, scale));
        continue;
      }
      if (canonical(was) === canonical(object)) continue;
      if (recreate(object, was) && !was.readOnly) {
        requests.push({ deleteObject: { objectId: object.id } }, ...createRequests(object, slide.id, scale));
        continue;
      }
      if (pick(was, GROUPS[0]!) !== pick(object, GROUPS[0]!))
        requests.push({ updatePageElementTransform: { objectId: object.id, applyMode: "ABSOLUTE",
          transform: transformFor(object, scale, facts.w0, facts.h0) } });
      if (was.readOnly) continue;
      if (object.kind === "table") {
        (object.rows ?? []).forEach((row, rowIndex) => row.forEach((text, columnIndex) => {
          const had = facts.cells?.[rowIndex]?.[columnIndex] ?? "";
          if (had === text) return;
          requests.push(...textRequests(object.id, text ? text.split("\n").map((line) => ({ runs: [{ text: line }] })) : [],
            { text: had, bullets: false }, false, { rowIndex, columnIndex }));
        }));
      } else if (object.kind !== "line" && canonical(was.paragraphs ?? []) !== canonical(object.paragraphs ?? []))
        requests.push(...textRequests(object.id, object.paragraphs ?? [], facts, object.kind === "text"));
      if (object.kind === "shape" || object.kind === "line") requests.push(...shapeProperties(object.id, object, was, object.kind === "line"));
      if ((was.alt ?? "") !== (object.alt ?? "")) requests.push({ updatePageElementAltText: { objectId: object.id, description: object.alt ?? "" } });
    }
    // Stacking: one move brings every object to the front in the target order.
    const common = slide.objects.filter((object) => beforeObjects.has(object.id)).map((object) => object.id);
    const was = (before?.objects ?? []).map((object) => object.id).filter((id) => keep.has(id));
    if (common.length > 1 && canonical(common) !== canonical(was))
      requests.push({ updatePageElementsZOrder: { pageElementObjectIds: slide.objects.map((object) => object.id), operation: "BRING_TO_FRONT" } });

    const notes = read.notesIds.get(slide.id);
    if (notes && (notes.text ?? "") !== (slide.notes ?? "")) {
      if (notes.text) requests.push({ deleteText: { objectId: notes.id, textRange: { type: "ALL" } } });
      if (slide.notes) requests.push({ insertText: { objectId: notes.id, insertionIndex: 0, text: slide.notes } });
    }
    if ((before?.background ?? undefined) !== slide.background && slide.background)
      requests.push({ updatePageProperties: { objectId: slide.id,
        pageProperties: { pageBackgroundFill: { solidFill: { color: { rgbColor: rgb(slide.background) } } } }, fields: "pageBackgroundFill.solidFill.color" } });
    if (!!before?.skipped !== !!slide.skipped)
      requests.push({ updateSlideProperties: { objectId: slide.id, slideProperties: { isSkipped: !!slide.skipped }, fields: "isSkipped" } });
  }
  return requests;
}

/**
 * What can go to Google: Spectra's ids made valid object ids, and Google-only
 * objects Google itself removed dropped (Spectra can't recreate them).
 */
export function prepareTarget(merged: SlideState[], read: SlidesRead) {
  const ids = new Map<string, string>();
  const taken = new Set<string>([...read.facts.keys(), ...read.slides.map((slide) => slide.id), ...[...read.notesIds.values()].map((notes) => notes.id)]);
  const idOf = (id: string) => {
    if (taken.has(id) && (read.facts.has(id) || read.slides.some((slide) => slide.id === id))) return id;
    const next = googleIdFor(id, taken);
    taken.add(next);
    if (next !== id) ids.set(id, next);
    return next;
  };
  const slides = merged.map((slide) => ({
    ...slide,
    id: idOf(slide.id),
    objects: slide.objects.filter((object) => !object.readOnly || read.facts.has(object.id)).map((object) => ({ ...object, id: idOf(object.id) })),
  }));
  return { slides, ids };
}

export function remapSlides(slides: SlideState[], ids: Map<string, string>): SlideState[] {
  if (!ids.size) return slides;
  return slides.map((slide) => ({ ...slide, id: ids.get(slide.id) ?? slide.id,
    objects: slide.objects.map((object) => ({ ...object, id: ids.get(object.id) ?? object.id })) }));
}

/** Spectra content with the ids Google now uses; links to renamed slides follow. */
export function remapSpectraIds(content: Record<string, unknown>, ids: Map<string, string>) {
  if (!ids.size) return content;
  const slides = ((content.slides as SpectraSlide[] | undefined) ?? []).map((slide) => ({
    ...slide,
    id: ids.get(slide.id) ?? slide.id,
    objects: slide.objects.map((object) => ({ ...object, id: ids.get(object.id) ?? object.id })),
  }));
  return { ...content, slides };
}
