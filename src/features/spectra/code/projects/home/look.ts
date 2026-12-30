import { normalizeCodeContent } from "../../model";
import type { CodeLook } from "../protocol";

/*
 * What a project looks like from outside, for its picture (project-picture.tsx).
 * A folder's comes from the computer it is on (bridge-core/src/code/look.rs);
 * a small project's is read here, from the files kept in Spectra, the same way.
 */

const LINES = 44;
const COLUMNS = 96;
const LANGUAGES: Record<string, string> = { ts: "TypeScript", tsx: "TypeScript", js: "JavaScript", jsx: "JavaScript", py: "Python", html: "HTML", css: "CSS", svg: "SVG" };

/** Each line as how far in it begins, then how long each word is. */
export function shapeOf(code: string): number[][] {
  return code
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .slice(0, LINES)
    .map((line) => {
      const start = Math.min(COLUMNS / 2, /^\s*/.exec(line)![0].replace(/\t/g, "  ").length);
      const told = [start];
      let at = start;
      for (const word of line.trim().split(/\s+/)) {
        const long = Math.min(word.length, COLUMNS - at);
        if (long <= 0) break;
        told.push(long);
        at += long + 1;
      }
      return told;
    });
}

const parts = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const whole = (hex: string) => (hex.length === 4 ? `#${[...hex.slice(1)].map((digit) => digit + digit).join("")}` : hex.slice(0, 7)).toLowerCase();

export function colorsOf(styles: string): Pick<CodeLook, "ground" | "colors"> {
  const HEX = "#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\\b";
  const ground = new RegExp(`(?:--bg|--background|background(?:-color)?)\\s*:[^;}]*?(${HEX})`, "i").exec(styles)?.[1];
  const count = new Map<string, number>();
  for (const [found] of styles.matchAll(new RegExp(HEX, "gi"))) {
    const color = whole(found);
    const strength = Math.max(...parts(color)) - Math.min(...parts(color));
    if (strength >= 70) count.set(color, (count.get(color) ?? 0) + strength);
  }
  const base = ground ? whole(ground) : null;
  const colors: string[] = [];
  const far = (a: string, b: string) => parts(a).reduce((sum, value, index) => sum + Math.abs(value - parts(b)[index]!), 0) > 90;
  for (const [color] of [...count].sort((a, b) => b[1] - a[1])) if (colors.length < 3 && [...colors, ...(base ? [base] : [])].every((known) => far(known, color))) colors.push(color);
  return { ground: base, colors };
}

/** Nothing for one whose files are somewhere else, or that has none yet. */
export function lookOfContent(content: unknown): CodeLook | undefined {
  if (!content || typeof content !== "object") return undefined;
  const { files } = normalizeCodeContent(content);
  const written = files.filter((file) => file.source.trim());
  if (!written.length) return undefined;
  const page = written.find((file) => /\.html?$/i.test(file.path));
  const main = [...written].filter((file) => /\.(?:[jt]sx?|py)$/i.test(file.path)).sort((a, b) => b.source.length - a.source.length)[0] ?? page ?? written[0]!;
  const said = /<title>([^<{%]{1,60})<\/title>/i.exec(page?.source ?? "")?.[1]?.trim();
  return {
    lines: shapeOf(main.source),
    language: LANGUAGES[main.path.split(".").at(-1)!.toLowerCase()] ?? "",
    ...colorsOf(written.filter((file) => /\.(?:css|html?)$/i.test(file.path)).map((file) => file.source).join("\n")),
    title: said || null,
  };
}

/*
 * How projects looked when they were last read, kept in this browser: a folder's
 * for when its computer isn't there, a small project's until it changes. Only
 * the lengths of words are in it, and none of them.
 */
const KEPT = "spectra:code:looks";
const KEPT_MOST = 40;
/** `at`: which state of a small project it was read from. */
export type KeptLook = CodeLook & { at?: number };

export function keptLooks(): Record<string, KeptLook> {
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT) ?? "{}") as Record<string, KeptLook>;
    return Object.fromEntries(Object.entries(kept).filter(([, look]) => Array.isArray(look?.lines) && Array.isArray(look.colors)));
  } catch {
    return {};
  }
}

/** The ones seen now stand before those from earlier, which go first when it is full. */
export function keepLooks(seen: Record<string, KeptLook>) {
  try {
    const all = { ...seen, ...Object.fromEntries(Object.entries(keptLooks()).filter(([id]) => !seen[id])) };
    localStorage.setItem(KEPT, JSON.stringify(Object.fromEntries(Object.entries(all).slice(0, KEPT_MOST))));
  } catch {
    // No room or no storage: the picture is drawn without it.
  }
}

/** Lines for one nothing is known of, always the same ones for the same project. */
export function linesFor(seed: string): number[][] {
  let state = [...seed].reduce((sum, letter) => (Math.imul(sum, 31) + letter.charCodeAt(0)) >>> 0, 7);
  const next = (most: number) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 2 ** 32) * most);
  };
  let depth = 0;
  return Array.from({ length: 30 }, () => {
    depth = Math.max(0, Math.min(4, depth + next(3) - 1));
    return [depth * 3, ...Array.from({ length: 1 + next(5) }, () => 2 + next(11))];
  });
}

/** Dark or light words on a colour. */
export const wordsOn = (hex: string) => {
  const [red, green, blue] = parts(hex);
  return red! * 0.299 + green! * 0.587 + blue! * 0.114 > 150 ? "#1b1a17" : "#f7f5f0";
};
