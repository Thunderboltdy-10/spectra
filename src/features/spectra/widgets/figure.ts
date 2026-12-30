import { withoutComments } from "../../../../shared/markup";
import { WIDGET_HUES, WIDGET_LIMITS, WIDGET_TOKENS } from "./widget-document";

/*
 * A figure as one still drawing: the SVG a visual is made of, with the theme's
 * colours written out for white paper. A Word file, and a picture anywhere
 * else, can't run a page or read the theme.
 */

export type PlainFigure = { svg: string; width: number; height: number };

export class FigureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FigureError";
  }
}

type Rgb = readonly [number, number, number];
const PAPER = "#ffffff";

function rgbOf(value: string): Rgb | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())?.[1];
  if (!hex) return null;
  const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
  return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) as unknown as Rgb;
}

const toLinear = (value: number) => (value /= 255) <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const fromLinear = (value: number) => Math.round(255 * Math.min(1, Math.max(0, value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055)));

function toOklab([red, green, blue]: Rgb) {
  const [r, g, b] = [toLinear(red), toLinear(green), toLinear(blue)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** `share` of the first colour in the second, as color-mix(in oklab) does it. */
function mixed(first: string, second: string, share: number) {
  const [a, b] = [rgbOf(first), rgbOf(second)];
  if (!a || !b) return first;
  const [from, to] = [toOklab(a), toOklab(b)];
  const [L, A, B] = from.map((value, index) => value * share + to[index]! * (1 - share)) as [number, number, number];
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const channels = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return `#${channels.map((value) => fromLinear(value).toString(16).padStart(2, "0")).join("")}`;
}

/** The theme's names for a figure on white paper. */
const THEME: ReadonlyMap<string, string> = (() => {
  const light = WIDGET_TOKENS.light;
  const ink = light["ink-1"]!;
  const names = new Map<string, string>(Object.entries({ ...light, "paper-0": PAPER, ink, muted: light["ink-2"]!, line: light["ink-3"]!, paper: PAPER, tile: light["paper-1"]!, hairline: mixed(ink, PAPER, 0.12) }));
  for (const [name, hue] of Object.entries(WIDGET_HUES)) {
    names.set(name, hue);
    names.set(`${name}-tint`, mixed(hue, PAPER, 0.18));
    names.set(`${name}-ink`, mixed(hue, ink, 0.45));
    names.set(`wash-${name}`, mixed(hue, PAPER, 0.14));
  }
  names.set("font-ui", "sans-serif");
  names.set("font-reading", "serif");
  names.set("font-mono", "monospace");
  return names;
})();

/** The most a drawing may come to once its own names are written out: names made of names can grow without end. */
const MOST_WRITTEN = 1_000_000;

/** var(--name, fallback) and color-mix() as the plain values they come to. */
function writtenOut(source: string) {
  // Only where a name starts, so a long run of dashes is read once and not again from each of them.
  const own = new Map([...source.matchAll(/(?<![\w-])--([\w-]+)\s*:\s*([^;}"']+)/g)].map((match) => [match[1]!, match[2]!.trim()]));
  let text = source;
  let written = 0;
  const put = (value: string) => {
    if ((written += value.length) > MOST_WRITTEN) throw new FigureError("The drawing's own colour names stand for each other too many times over. Write the values out.");
    return value;
  };
  // The innermost first, so one inside another is a value by the time the outer one is read.
  for (let turn = 0; turn < 8 && /var\(/i.test(text); turn += 1)
    text = text.replace(/var\(\s*--([\w-]+)\s*(?:,([^()]*))?\)/gi, (_whole, name: string, fallback?: string) => put(own.get(name) ?? THEME.get(name) ?? (fallback?.trim() || THEME.get("ink")!)));
  return text.replace(/color-mix\(\s*in\s+\w+\s*,\s*(#[0-9a-f]{3,6})\s*([\d.]+%)?\s*,\s*(#[0-9a-f]{3,6}|white|black|transparent)\s*([\d.]+%)?\s*\)/gi,
    (_whole, first: string, one: string | undefined, second: string, two: string | undefined) => {
      const other = { white: PAPER, transparent: PAPER, black: "#000000" }[second.toLowerCase()] ?? second;
      const share = one ? parseFloat(one) / 100 : two ? 1 - parseFloat(two) / 100 : 0.5;
      return mixed(first, other, share);
    });
}

const LOWERED = new Map([..."₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎"].map((letter, index) => [letter, "0123456789+−=()"[index]!]));
const RAISED = new Map([..."⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ"].map((letter, index) => [letter, "0123456789+−=()n"[index]!]));

/** CO₂ with its 2 set small and low, whatever font draws it: few carry the little figures themselves. */
function withScripts(svg: string) {
  const open: string[] = [];
  return svg.replace(/<!--[^]*?-->|<\/?([\w:-]+)[^>]*?(\/?)>|[^<]+/g, (piece, name: string | undefined, alone: string | undefined) => {
    if (name) {
      if (piece.startsWith("</")) open.pop();
      else if (!alone) open.push(name.toLowerCase());
      return piece;
    }
    if (piece.startsWith("<") || !open.includes("text") || ["style", "title", "desc"].includes(open.at(-1)!)) return piece;
    const set = (run: string, letters: Map<string, string>, shift: string) => `<tspan baseline-shift="${shift}" font-size="70%">${[...run].map((letter) => letters.get(letter)).join("")}</tspan>`;
    return piece.replace(/[₀-₉₊₋₌₍₎]+/gu, (run) => set(run, LOWERED, "sub")).replace(/[⁰¹²³⁴-⁹⁺⁻⁼⁽⁾ⁿ]+/gu, (run) => set(run, RAISED, "super"));
  });
}

const attribute = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(1).find((value) => value !== undefined);
const lengthOf = (value: string | undefined) => (value && /^\s*[\d.]+\s*(?:px)?\s*$/i.test(value) ? parseFloat(value) : undefined);

const SHAPE = /^(?:circle|ellipse|rect|path|polygon|polyline)$/i;
const FILLED = /\s(?:fill|class)\s*=|\sstyle\s*=\s*(?:"[^"]*\bfill\s*:|'[^']*\bfill\s*:)/i;

/**
 * A shape with an outline and no word anywhere about its inside is drawn as an outline: SVG itself would fill it
 * black, over what is in it. The same for a figure in the thread: widgetThemeCss in widget-document.ts.
 */
function withoutBlackInsides(svg: string) {
  const open: boolean[] = [];
  return svg.replace(/<\/[\w:-]+\s*>|<([\w:-]+)([^<>]*)>/g, (piece, name: string | undefined, rest: string | undefined) => {
    if (!name) {
      open.pop();
      return piece;
    }
    const filled = FILLED.test(rest!) || Boolean(open.at(-1));
    if (!/\/\s*$/.test(rest!)) open.push(filled);
    return !filled && SHAPE.test(name) && /\sstroke\s*=/i.test(rest!) ? `<${name} fill="none"${rest}>` : piece;
  });
}

/** Reads a visual as one still SVG on white paper. Throws a FigureError that says what to draw instead. */
export function plainFigure(html: string): PlainFigure {
  if (html.length > WIDGET_LIMITS.maxHtmlChars) throw new FigureError(`The drawing is ${html.length.toLocaleString("en")} characters; the limit is ${WIDGET_LIMITS.maxHtmlChars.toLocaleString("en")}. Draw less in it.`);
  const source = html.trim();
  const styles: string[] = [];
  const bare = withoutComments(source).replace(/^(?:\s*<style[^>]*>([^]*?)<\/style>)+/i, (block) => { styles.push(...[...block.matchAll(/<style[^>]*>([^]*?)<\/style>/gi)].map((match) => match[1]!)); return ""; }).trim();
  const still = "In a Word file a figure is kept as a picture: draw one <svg> with a viewBox and nothing outside it";
  if (!/^<svg[\s>]/i.test(bare) || !/<\/svg>$/i.test(bare) || (bare.match(/<svg[\s>]/gi) ?? []).length !== 1)
    throw new FigureError(`${still}. For a layout of words use a table or a list, and for a graph of numbers a \`\`\`chart fence.`);
  if (/<script[\s>]|<foreignObject[\s>]|\son\w+\s*=/i.test(bare))
    throw new FigureError(`${still}, with no script, HTML or controls in it. Something to use, such as a slider, goes in the thread with show_widget.`);
  const open = /^<svg[^>]*>/i.exec(bare)![0];
  const box = attribute(open, "viewBox")?.trim().split(/[\s,]+/).map(Number);
  const width = box?.[2] || lengthOf(attribute(open, "width")) || 0;
  const height = box?.[3] || lengthOf(attribute(open, "height")) || 0;
  if (!(width > 0 && height > 0)) throw new FigureError(`${still}, with a viewBox that gives its size, such as viewBox="0 0 640 300".`);
  const kept = open
    .replace(/\s(?:width|height|xmlns|preserveAspectRatio)\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    .replace(/\s*\/?>$/, "");
  const inner = bare.slice(open.length, -"</svg>".length)
    // A still picture shows a drawing as it stands before it moves.
    .replace(/<(animate|animateTransform|animateMotion|set)\b[^>]*?(?:\/>|>[^]*?<\/\1>)/gi, "");
  const root = `${kept} xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"${/\sviewBox\s*=/i.test(kept) ? "" : ` viewBox="0 0 ${width} ${height}"`}${/\sfont-family\s*=/i.test(kept) ? "" : ' font-family="sans-serif"'}${/\scolor\s*=/i.test(kept) ? "" : ` color="${THEME.get("ink")}"`}>`;
  const drawn = `${root}${styles.length ? `<style>${styles.join("\n")}</style>` : ""}${inner}</svg>`;
  return { svg: withScripts(writtenOut(withoutBlackInsides(drawn))), width, height };
}
