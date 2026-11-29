/*
 * The attributes the kit puts on what it draws, so the AI's performer finds
 * any control, section or object on any page without per-page code
 * (docs/workspace/07-ai.md, "Targets come from the kit"):
 *
 * - `data-spectra-target`: the command or field id a control runs or edits.
 * - `data-spectra-section`: the App Map section a part of a page is.
 * - `data-spectra-object`: the object a row or tile shows, as `type:id`.
 *
 * Editors use `data-spectra-target` for content paths too (targetAttrs);
 * those are slash paths and never collide with a command id.
 */

export const TARGET_ATTRIBUTE = "data-spectra-target";
export const SECTION_ATTRIBUTE = "data-spectra-section";
export const OBJECT_ATTRIBUTE = "data-spectra-object";

/** Every attribute a performance can land on. */
export const SPECTRA_TARGET_ATTRIBUTES = [TARGET_ATTRIBUTE, SECTION_ATTRIBUTE, OBJECT_ATTRIBUTE];

/** `data-spectra-target` for a command or field id; nothing without one. */
export function commandTarget(id: string | undefined): { "data-spectra-target"?: string } {
  return id ? { "data-spectra-target": id } : {};
}

/** `data-spectra-object` for what a row or tile shows. */
export function objectAttrs(type: string, id: string): { "data-spectra-object": string } {
  return { "data-spectra-object": `${type}:${id}` };
}

/** The id half of an element's `data-spectra-object`, if it has one. */
export function objectIdOf(element: Element | null | undefined): string | null {
  const value = element?.getAttribute(OBJECT_ATTRIBUTE);
  if (!value) return null;
  const colon = value.indexOf(":");
  return colon < 0 ? value : value.slice(colon + 1);
}

/** A selector value, quoted safely: a key can never become selector syntax. */
function quoted(value: string) {
  return `"${value.replace(/[\x00-\x1f\x7f"\\]/g, (character) => `\\${character.charCodeAt(0).toString(16)} `)}"`;
}

/** The element for one object id, of any type. */
export function objectSelector(id: string): string {
  return `[${OBJECT_ATTRIBUTE}$=${quoted(`:${id}`)}]`;
}

/** Every element that stands for a key: a command or field, a section, an object (`type:id` or a bare id). */
/** The page section the App Map names, by id. */
export function sectionSelector(id: string): string {
  return `[${SECTION_ATTRIBUTE}=${quoted(id)}]`;
}

export function spectraTargetSelector(key: string): string {
  return [
    `[${TARGET_ATTRIBUTE}=${quoted(key)}]`,
    `[${SECTION_ATTRIBUTE}=${quoted(key)}]`,
    `[${OBJECT_ATTRIBUTE}=${quoted(key)}]`,
    objectSelector(key),
  ].join(", ");
}
