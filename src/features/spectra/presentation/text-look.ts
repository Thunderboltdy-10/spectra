import { lineLook } from "./lines";
import { presentationObjectParagraphs, withPresentationObjectParagraphs, type PresentationObject, type PresentationParagraph, type PresentationTextRun } from "./model";

/*
 * What the text tools do to a whole box: every word in it takes the new look,
 * the ones that had their own included, as when a box is chosen in PowerPoint.
 */

type BoxLook = Partial<Record<"fontFamily" | "fontSize" | "fontWeight" | "italic" | "underline" | "textDecoration" | "color" | "align" | "lineHeight", unknown>>;

/** The property of a run that says the same thing as a box's own look. */
const RUN_KEY: Partial<Record<keyof BoxLook, keyof PresentationTextRun>> = {
  fontFamily: "fontFamily", fontSize: "fontSizePt", fontWeight: "bold", italic: "italic", underline: "underline", textDecoration: "strike", color: "color",
};

export const holdsWords = (object: PresentationObject) => (object.type === "text" || object.type === "shape") && !lineLook(object);

const without = <T extends object>(value: T, keys: ReadonlySet<string>): T =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !keys.has(key))) as T;

export function restyleBox(object: PresentationObject, look: BoxLook) {
  const style: Record<string, unknown> = { ...object.style, ...look };
  for (const key of Object.keys(look)) if (style[key] === undefined) delete style[key];
  object.style = style;
  const content = object.content as { paragraphs?: unknown } | null;
  if (!content || typeof content !== "object" || !Array.isArray(content.paragraphs)) return;
  const said = new Set(Object.keys(look).flatMap((key) => RUN_KEY[key as keyof BoxLook] ?? []) as string[]);
  const aligned = new Set("align" in look ? ["alignment"] : []);
  object.content = {
    ...content,
    paragraphs: (content.paragraphs as PresentationParagraph[]).map((paragraph) => ({ ...without(paragraph, aligned), runs: paragraph.runs.map((run) => without(run, said)) })),
  };
}

/** What the runs with words in a box say, over the look of the box itself: undefined where they differ. */
export function boxSays<K extends "bold" | "italic" | "underline" | "strike" | "fontFamily" | "fontSizePt" | "color">(object: PresentationObject, key: K, own: PresentationTextRun[K]): PresentationTextRun[K] {
  const runs = presentationObjectParagraphs(object).flatMap((paragraph) => paragraph.runs.filter((run) => run.text.trim()));
  if (!runs.length) return own;
  const first = runs[0]![key] ?? own;
  return runs.every((run) => (run[key] ?? own) === first) ? first : undefined;
}

export function boxAlignment(object: PresentationObject, own: string): string | undefined {
  const paragraphs = presentationObjectParagraphs(object);
  const first = paragraphs[0]?.alignment ?? own;
  return paragraphs.every((paragraph) => (paragraph.alignment ?? own) === first) ? first : undefined;
}

/** The list every line of a box with words is in. */
export function boxList(object: PresentationObject, own: "bullet" | "numbered" | undefined): "bullet" | "numbered" | undefined {
  const lines = presentationObjectParagraphs(object).filter((paragraph) => paragraph.runs.some((run) => run.text.trim()));
  const kind = (paragraph: PresentationParagraph) => paragraph.checked !== undefined ? "task" : paragraph.bullet ?? own ?? "none";
  const first = lines[0] && kind(lines[0]);
  return first && first !== "none" && first !== "task" && lines.every((line) => kind(line) === first) ? first : undefined;
}

/** Puts every line of a box in a list, or takes them all out of one. */
export function listBox(object: PresentationObject, list: "bullet" | "numbered" | "none") {
  // Bullets the bar once typed into the words themselves.
  const typed = typeof object.style?.listStyle === "string" && object.style.listStyle !== "none" ? /^\s*(?:•\s+|\d+\.\s+)/ : undefined;
  const paragraphs = presentationObjectParagraphs(object).map(({ checked: _checked, ...paragraph }) => ({
    ...paragraph,
    bullet: list,
    runs: paragraph.runs.map((run, index) => typed && !index ? { ...run, text: run.text.replace(typed, "") } : run),
  }));
  Object.assign(object, withPresentationObjectParagraphs(object, paragraphs));
  if (object.style && "listStyle" in object.style) object.style = without(object.style, new Set(["listStyle"]));
}
