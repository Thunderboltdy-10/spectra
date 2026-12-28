import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { GLYPHS, type IconName } from "./glyphs";

/*
 * A Spectra glyph as SVG text, for figures that are written as markup (a
 * reply's own drawings, 07 "Replies that show"): the same drawing the app
 * uses, so a mail in a figure is the mail in the rail.
 */

const KEPT = new Set(["viewBox", "pathLength", "gradientUnits", "gradientTransform", "clipPathUnits"]);
const attributeName = (name: string) => (KEPT.has(name) ? name : name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`));
const escaped = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

function markupOf(node: ReactNode): string {
  let out = "";
  Children.forEach(node, (child) => {
    if (typeof child === "string" || typeof child === "number") out += escaped(String(child));
    if (!isValidElement<Record<string, unknown> & { children?: ReactNode }>(child)) return;
    const { type, props } = child;
    if (type === Fragment) out += markupOf(props.children);
    else if (typeof type === "function") out += markupOf((type as (props: unknown) => ReactNode)(props));
    else if (typeof type === "string") {
      const attributes = Object.entries(props)
        .filter(([name, value]) => (typeof value === "string" || typeof value === "number") && name !== "className")
        .map(([name, value]) => ` ${attributeName(name)}="${escaped(String(value))}"`)
        .join("");
      out += `<${type}${attributes}>${markupOf(props.children)}</${type}>`;
    }
  });
  return out;
}

const kept = new Map<string, string>();

/** The glyph's shapes on its 20-unit box, or null for a name there is no glyph for. */
export function glyphMarkup(name: string): string | null {
  if (!Object.hasOwn(GLYPHS, name)) return null;
  let markup = kept.get(name);
  if (markup === undefined) {
    // An icon's accent is the colour it is given; its spectrum has no gradient to point at here.
    markup = markupOf(GLYPHS[name as IconName]({ spectrum: "none", id: `figure-${name}` }))
      .replace(/var\(--icon-accent,\s*currentColor\)/g, "currentColor")
      .replace(/url\(#none\)/g, "currentColor");
    kept.set(name, markup);
  }
  return markup;
}
