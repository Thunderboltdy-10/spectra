import { formulaIdentity } from "../sheets/formula-text";
import { pptxTextFromObjects } from "./pptx-readback";
import type { PptxProjection, XlsxProjection } from "./projection-contracts";

/** A change the file can't hold: it stays in Spectra while the rest is written. */
export type UnwrittenChange = { regionId: string; text: string; reason: string };

const ATTEMPTS = 5;
const TOGETHER = 400;

const words = (value: string) => value.replace(/\s+/g, " ").trim();

function cells(projection: XlsxProjection, index: number) {
  return new Map(projection.sheets[index]!.cells.flatMap((cell) => {
    const held = cell.formula ? `=${formulaIdentity(cell.formula)}`
      : cell.value === null || cell.value === undefined || cell.value === "" ? "" : typeof cell.value === "object" ? JSON.stringify(cell.value) : words(String(cell.value));
    return held ? [[cell.ref, held] as const] : [];
  }));
}

const DRAWN = new Set(["text", "shape", "image", "chart", "table"]);

function slideWords(slide: PptxProjection["slides"][number]) {
  return words(pptxTextFromObjects(slide.objects as Parameters<typeof pptxTextFromObjects>[0]).join(" "));
}

/**
 * What of a save the file did not keep, or null when every slide, word, object,
 * sheet, cell and formula is there. How it looks is the file's to settle: a
 * format that reopens a little differently is no reason to hold the rest back.
 */
export function officeReadbackLoss(
  requested: PptxProjection | XlsxProjection,
  readback: PptxProjection | XlsxProjection,
  isSheet: boolean,
  aside: ReadonlySet<string> = new Set(),
): string | null {
  if (isSheet) {
    const want = requested as XlsxProjection, got = readback as XlsxProjection;
    if (want.sheets.length !== got.sheets.length) return `Excel reopened ${got.sheets.length} sheets where ${want.sheets.length} were written`;
    for (const [index, sheet] of want.sheets.entries()) {
      if (aside.has(sheet.id)) continue;
      if (sheet.name !== got.sheets[index]!.name) return `sheet "${sheet.name}" did not reach Excel as it was written`;
      const wanted = cells(want, index), read = cells(got, index);
      for (const ref of new Set([...wanted.keys(), ...read.keys()]))
        if (wanted.get(ref) !== read.get(ref)) return `cell ${sheet.name}!${ref} did not reach Excel as it was written`;
    }
    return null;
  }
  const want = requested as PptxProjection, got = readback as PptxProjection;
  if (want.slides.length !== got.slides.length) return `PowerPoint reopened ${got.slides.length} slides where ${want.slides.length} were written`;
  for (const [index, slide] of want.slides.entries()) {
    if (aside.has(slide.id)) continue;
    const read = got.slides[index]!;
    if (slideWords(slide) !== slideWords(read)) return `the text of slide ${index + 1} did not reach PowerPoint as it was written`;
    if (words(slide.speakerNotes) !== words(read.speakerNotes)) return `the notes of slide ${index + 1} did not reach PowerPoint as they were written`;
    if ((slide.transition?.kind ?? "none") !== (read.transition?.kind ?? "none") && slide.transition) return `the transition of slide ${index + 1} did not reach PowerPoint as it was written`;
    const drawn = (candidate: typeof slide) => candidate.objects.filter((object) => DRAWN.has(object.type)).length;
    if (drawn(slide) > drawn(read)) return `an object on slide ${index + 1} did not reach PowerPoint`;
  }
  return null;
}

/**
 * Runs `write` over every change; when one can't be written, leaves that change
 * out, says which, and writes the rest. `write` throws what it can't prove.
 */
export async function writeWithoutUnwritable<Operation, Result>(
  operations: readonly Operation[],
  write: (operations: readonly Operation[], aside: ReadonlySet<string>) => Promise<Result>,
  describe: (operation: Operation) => { regionId: string; text: string },
): Promise<{ result: Result; unwritten: UnwrittenChange[] }> {
  let left = [...operations];
  const unwritten: UnwrittenChange[] = [];
  for (let tries = 0; ; tries++) {
    const aside = new Set(unwritten.map((change) => change.regionId));
    try {
      return { result: await write(left, aside), unwritten };
    } catch (error) {
      if (tries >= ATTEMPTS || !left.length || left.length > TOGETHER) throw error;
      // The first change after which the file can no longer be written. The
      // changes before it are the only ones a check may judge.
      let low = 0, high = left.length, reason = error;
      while (low < high) {
        const middle = (low + high) >> 1;
        try {
          await write(left.slice(0, middle), new Set([...aside, ...left.slice(middle).map((operation) => describe(operation).regionId)]));
          low = middle + 1;
        } catch (failure) {
          reason = failure;
          high = middle;
        }
      }
      const at = Math.min(low, left.length) - 1;
      if (at < 0) throw error;
      const failing = left[at]!;
      unwritten.push({ ...describe(failing), reason: reason instanceof Error ? reason.message : String(reason) });
      left = left.filter((operation) => operation !== failing);
    }
  }
}
