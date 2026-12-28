import { glyphMarkup } from "@/components/icons/glyph-markup";

/*
 * `<icon name="mail" x="40" y="24" size="24" color="var(--green)"/>` in a
 * reply's figure or panel: Spectra's own glyph, drawn there. The AI writes a
 * name instead of drawing a small envelope blind, and Setup's figures are
 * written the same way.
 */

const ICON = /<icon\b((?:\s+[\w-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(?:\/>|>\s*<\/icon\s*>)/gi;
const ATTRIBUTE = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
/** A colour, one of the reply's own names or a plain one; never anything that could close the attribute. */
const COLOUR = /^(?:currentColor|var\(--[\w-]+\)|#[0-9a-f]{3,8}|[a-z]{3,20})$/i;

const number = (value: string | undefined, otherwise: number) => {
  const read = Number.parseFloat(value ?? "");
  return Number.isFinite(read) ? read : otherwise;
};

/** The markup with every `<icon>` drawn: placed shapes in a figure, a small inline picture in a panel. */
export function drawIcons(code: string, inside: "svg" | "html"): string {
  if (!/<icon\b/i.test(code)) return code;
  // A panel may hold a figure: an icon within its <svg> is placed there like any shape.
  if (inside === "html" && /<svg\b/i.test(code))
    return code
      .split(/(<svg\b[^]*?(?:<\/svg\s*>|$))/i)
      .map((part, index) => (index % 2 ? drawIcons(part, "svg") : drawIcons(part, "html")))
      .join("");
  return code.replace(ICON, (_all, written: string) => {
    const given: Record<string, string> = {};
    for (const [, name, double, single] of written.matchAll(ATTRIBUTE)) given[name!.toLowerCase()] = double ?? single ?? "";
    const markup = glyphMarkup((given.name ?? "").trim());
    if (!markup) return "";
    const size = Math.min(400, Math.max(8, number(given.size, inside === "svg" ? 24 : 18)));
    const colour = COLOUR.test((given.color ?? given.stroke ?? "").trim()) ? (given.color ?? given.stroke)!.trim() : inside === "svg" ? "var(--ink)" : "currentColor";
    // A line keeps its weight as the glyph grows, as it does in the app.
    const weight = Math.round((1.5 * Math.min(1, 26 / size)) * 100) / 100;
    const look = `fill="none" stroke="currentColor" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round"`;
    if (inside === "html") return `<svg viewBox="0 0 20 20" width="${size}" height="${size}" ${look} style="color:${colour};display:inline-block;vertical-align:-0.2em;flex:none" aria-hidden="true">${markup}</svg>`;
    return `<g color="${colour}" ${look} transform="translate(${number(given.x, 0)} ${number(given.y, 0)}) scale(${Math.round((size / 20) * 1000) / 1000})">${markup}</g>`;
  });
}

/** An `<icon` still being written would be shown as nothing or as broken markup: it waits for its end. */
export const withoutOpenIcon = (code: string) => code.replace(/<icon\b[^>]*$/i, "");
