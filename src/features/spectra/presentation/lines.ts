import type { PresentationObject, PresentationSlide } from "./model";

/*
 * A straight line between two points, with or without arrowheads: one drawn on
 * the page, or a line or connector of PowerPoint's. The object's frame is the
 * box between its ends. A level or plumb line has no box to speak of, so its
 * frame is 10 deep to stay in reach, and says which edge the line runs along.
 */

export type LineCourse = { flipH?: true; flipV?: true; straight?: "horizontal" | "vertical" };
export type LineLook = LineCourse & { color?: string; width: number; dashed?: true; arrowStart?: true; arrowEnd?: true };
export type LineArrows = "none" | "end" | "both";
type Point = { x: number; y: number };

/** The name a line drawn here has among the slide's shapes. */
export const LINE_SHAPE = "connector";
export const NATIVE_LINES = /^(line|straightConnector1|bentConnector\d|curvedConnector\d)$/;
/** Thinner than this a frame is a level or plumb line's. */
export const LINE_FRAME = 10;

const record = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const nativeLine = (object: PresentationObject) => {
  const look = record(record(object.content).nativeAppearance) as LineCourse & { geometry?: string; line?: string; lineWidth?: number; dashed?: true; arrowStart?: true; arrowEnd?: true };
  return look.geometry && NATIVE_LINES.test(look.geometry) ? look : undefined;
};

/** How a line is drawn, or nothing for an object that isn't one. */
export function lineLook(object: PresentationObject): LineLook | undefined {
  const native = nativeLine(object);
  if (!native && object.style?.shape !== LINE_SHAPE) return undefined;
  const { flipH, flipV, straight, dashed, arrowStart, arrowEnd } = native ?? record(object.style?.line) as LineLook;
  const color = object.style?.stroke ?? native?.line;
  return {
    ...(typeof color === "string" ? { color } : {}),
    width: Number(object.style?.strokeWidth ?? native?.lineWidth ?? 1) || 1,
    ...(flipH ? { flipH } : {}), ...(flipV ? { flipV } : {}), ...(straight ? { straight } : {}),
    ...(dashed ? { dashed } : {}), ...(arrowStart ? { arrowStart } : {}), ...(arrowEnd ? { arrowEnd } : {}),
  };
}

/** Which way a line runs inside its frame. */
export function lineWay(object: PresentationObject): LineCourse | undefined {
  const look = lineLook(object);
  if (!look) return undefined;
  const { flipH, flipV, straight } = look;
  return { ...(flipH ? { flipH } : {}), ...(flipV ? { flipV } : {}), ...(straight ? { straight } : {}) };
}

/** The two ends inside the frame, before the object is turned. */
export function lineCourse({ width, height }: { width: number; height: number }, { flipH, flipV, straight }: LineCourse): { start: Point; end: Point } {
  const across = straight === "vertical" ? 0 : width, down = straight === "horizontal" ? 0 : height;
  return { start: { x: flipH ? across : 0, y: flipV ? down : 0 }, end: { x: flipH ? 0 : across, y: flipV ? 0 : down } };
}

/** Where the ends stand on the slide. */
export function lineEnds(object: PresentationObject): { start: Point; end: Point } | undefined {
  const look = lineLook(object);
  if (!look) return undefined;
  const { start, end } = lineCourse(object, look);
  const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const angle = object.rotation * Math.PI / 180;
  const placed = ({ x, y }: Point) => ({
    x: object.x + middle.x + (x - middle.x) * Math.cos(angle) - (y - middle.y) * Math.sin(angle),
    y: object.y + middle.y + (x - middle.x) * Math.sin(angle) + (y - middle.y) * Math.cos(angle),
  });
  return { start: placed(start), end: placed(end) };
}

/** Draws the line between two points. */
export function setLineEnds(object: PresentationObject, start: Point, end: Point) {
  const across = end.x - start.x, down = end.y - start.y;
  const level = Math.abs(down) < LINE_FRAME && Math.abs(across) >= Math.abs(down), plumb = !level && Math.abs(across) < LINE_FRAME;
  object.x = plumb ? start.x : Math.min(start.x, end.x);
  object.y = level ? start.y : Math.min(start.y, end.y);
  object.width = plumb ? LINE_FRAME : Math.max(LINE_FRAME, Math.abs(across));
  object.height = level ? LINE_FRAME : Math.abs(down);
  object.rotation = 0;
  const course: LineCourse = { ...(across < 0 && !plumb ? { flipH: true } : {}), ...(down < 0 && !level ? { flipV: true } : {}), ...(level ? { straight: "horizontal" } : plumb ? { straight: "vertical" } : {}) };
  const without = (look: object) => Object.fromEntries(Object.entries(look).filter(([key]) => !["flipH", "flipV", "straight"].includes(key)));
  const native = nativeLine(object);
  if (native) object.content = { ...record(object.content), nativeAppearance: { ...without(native), ...course } };
  else object.style = { ...object.style, line: { ...without(record(object.style?.line)), ...course } };
}

export const lineArrows = (look: LineLook): LineArrows => look.arrowStart && look.arrowEnd ? "both" : look.arrowStart || look.arrowEnd ? "end" : "none";

/** Only on a line drawn here: PowerPoint's own keeps the heads it has. */
export function setLineArrows(object: PresentationObject, arrows: LineArrows) {
  if (object.style?.shape !== LINE_SHAPE) return;
  const { arrowStart: _start, arrowEnd: _end, ...line } = record(object.style.line);
  object.style = { ...object.style, line: { ...line, ...(arrows !== "none" ? { arrowEnd: true } : {}), ...(arrows === "both" ? { arrowStart: true } : {}) } };
}

const near = 12;

/**
 * One step of dragging an end. It catches the middle of another object's
 * sides, where an arrow usually points, or else falls level or plumb with the
 * other end; `even` (Shift) keeps it to the eight compass directions.
 */
export function dragLineEnd(object: PresentationObject, start: PresentationSlide, handle: "start" | "end", by: Point, slideHeight: number, options: { snap?: boolean; even?: boolean } = {}) {
  const from = start.objects.find((candidate) => candidate.id === object.id);
  const ends = from && lineEnds(from);
  if (!ends) return;
  const fixed = handle === "start" ? ends.end : ends.start, held = ends[handle];
  let point = { x: Math.min(1_000, Math.max(0, held.x + by.x)), y: Math.min(slideHeight, Math.max(0, held.y + by.y)) };
  const sides = options.snap === false || options.even ? [] : start.objects.flatMap((other) => other.id === object.id || other.hidden || other.type === "group" || lineLook(other) || other.rotation ? [] : [
    { x: other.x + other.width / 2, y: other.y }, { x: other.x + other.width / 2, y: other.y + other.height },
    { x: other.x, y: other.y + other.height / 2 }, { x: other.x + other.width, y: other.y + other.height / 2 },
  ]);
  const caught = sides.map((side) => ({ side, away: Math.hypot(side.x - point.x, side.y - point.y) })).filter(({ away }) => away <= near).sort((left, right) => left.away - right.away)[0];
  if (caught) point = caught.side;
  else if (options.even) {
    const length = Math.hypot(point.x - fixed.x, point.y - fixed.y), step = Math.PI / 4;
    const angle = Math.round(Math.atan2(point.y - fixed.y, point.x - fixed.x) / step) * step;
    point = { x: fixed.x + Math.cos(angle) * length, y: fixed.y + Math.sin(angle) * length };
  }
  if (handle === "start") setLineEnds(object, point, fixed);
  else setLineEnds(object, fixed, point);
}

/** How long an arrowhead is on a line of this width, as PowerPoint draws its middle size. */
export const arrowLength = (width: number) => 3 * Math.max(2.1, width);
/** The corners of the arrowhead at the end of a line. */
export function arrowHead(tip: Point, from: Point, width: number): Point[] {
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x), length = arrowLength(width), half = length / 2;
  const back = { x: tip.x - Math.cos(angle) * length, y: tip.y - Math.sin(angle) * length };
  return [tip, { x: back.x - Math.sin(angle) * half, y: back.y + Math.cos(angle) * half }, { x: back.x + Math.sin(angle) * half, y: back.y - Math.cos(angle) * half }];
}
/** The line itself, stopped short of its heads so no blunt end shows past a tip. */
export function lineBody({ start, end }: { start: Point; end: Point }, look: LineLook) {
  const length = Math.hypot(end.x - start.x, end.y - start.y) || 1, cut = Math.min(length / 2, arrowLength(look.width) * 0.7) / length;
  const toward = (point: Point, other: Point, by: number) => ({ x: point.x + (other.x - point.x) * by, y: point.y + (other.y - point.y) * by });
  return { start: look.arrowStart ? toward(start, end, cut) : start, end: look.arrowEnd ? toward(end, start, cut) : end };
}
