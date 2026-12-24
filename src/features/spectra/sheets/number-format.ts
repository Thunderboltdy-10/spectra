import { serialToDate } from "./excel-serial";

/**
 * How a number looks in a cell. One reader of Excel's format codes for the
 * grid, for exports and for the TEXT function, so they can't disagree. A
 * format is a view of a value and never changes it.
 */

export function dateFromSerial(value: number, date1904 = false) {
  if (Math.abs(value) < 3_000_000) return serialToDate(value, date1904);
  return new Date(value);
}

/**
 * A number nobody has formatted, as Excel's General shows it: every digit that
 * fits, no thousands separators (a year is a year), and powers of ten only for
 * what is very large or very small.
 */
export function generalNumber(value: number, locale?: string) {
  const size = Math.abs(value);
  if (size && (size >= 1e11 || size < 1e-4)) return powerOfTen(value, 0, 5, 2, true, locale);
  const digits = size < 1 ? 1 : Math.floor(Math.log10(size)) + 1;
  return new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: Math.max(0, 10 - digits) }).format(value);
}

function powerOfTen(value: number, least: number, most: number, exponentDigits: number, plus: boolean, locale?: string) {
  const [body = "0", power = "0"] = value.toExponential(most).split("e");
  const exponent = Number(power);
  const mantissa = new Intl.NumberFormat(locale, { minimumFractionDigits: least, maximumFractionDigits: most }).format(Number(body));
  return `${mantissa}E${exponent < 0 ? "-" : plus ? "+" : ""}${String(Math.abs(exponent)).padStart(exponentDigits, "0")}`;
}

/** A fraction close to `value`, with a denominator no larger than `limit`. */
export function fractionText(value: number, limit = 99) {
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(value);
  const whole = Math.floor(absolute);
  const remainder = absolute - whole;
  if (remainder < 1 / (2 * limit)) return `${sign}${whole}`;
  let best = { over: 1, under: 1, error: Number.POSITIVE_INFINITY };
  for (let under = 1; under <= limit; under += 1) {
    const over = Math.round(remainder * under);
    const error = Math.abs(remainder - over / under);
    if (over && error < best.error - 1e-12) best = { over, under, error };
  }
  if (best.over === best.under) return `${sign}${whole + 1}`;
  return `${sign}${whole ? `${whole} ` : ""}${best.over}/${best.under}`;
}

type Piece = { kind: "words" | "date" | "number"; text: string };

/** The parts of a code for positive; negative; zero numbers. */
function sectionsOf(code: string) {
  const sections = [""];
  for (const part of code.match(/"[^"]*"?|\\.|\[[^\]]*\]?|[^"\\[;]+|;/g) ?? []) {
    if (part === ";") sections.push("");
    else sections[sections.length - 1] += part;
  }
  return sections;
}

const NUMBER_PATTERN = /[0#?][0#?,]*(?:\.[0#?]*)?(?:E[+-][0#?]+)?|\.[0#?]+(?:E[+-][0#?]+)?/i;

function piecesOf(section: string): Piece[] {
  const pieces: Piece[] = [];
  let rest = section;
  const dates = /[ymdhs]/i.test(section.replace(/"[^"]*"?|\\.|\[(?!h+\]|m+\]|s+\])[^\]]*\]?/gi, "").replace(/General/gi, ""));
  const take = (match: RegExpExecArray | null, kind: Piece["kind"], text = match?.[0] ?? "") => {
    if (!match) return false;
    if (text) pieces.push({ kind, text });
    rest = rest.slice(match[0].length);
    return true;
  };
  while (rest) {
    let match = /^"([^"]*)"?/.exec(rest);
    if (take(match, "words", match?.[1])) continue;
    match = /^\\(.)/.exec(rest);
    if (take(match, "words", match?.[1])) continue;
    match = /^_./.exec(rest); // a gap as wide as the next letter
    if (take(match, "words", " ")) continue;
    match = /^\*./.exec(rest); // fills the cell; there is no cell here
    if (take(match, "words", "")) continue;
    match = /^\[\$([^\]-]*)[^\]]*\]/.exec(rest); // a currency sign
    if (take(match, "words", match?.[1])) continue;
    if (dates) {
      if (take(/^(?:\[(?:h+|m+|s+)\]|AM\/PM|A\/P|y+|m+|d+|h+|s+)/i.exec(rest), "date")) continue;
      if (take(/^\.0+/.exec(rest), "date")) continue;
    }
    if (take(/^\[[^\]]*\]?/.exec(rest), "words", "")) continue; // a color or a condition
    if (!dates) {
      const number = new RegExp(`^(?:General|${NUMBER_PATTERN.source})`, "i").exec(rest);
      if (take(number, "number")) continue;
    }
    take(/^[\s\S]/.exec(rest), "words");
  }
  return pieces;
}

function dateText(value: number, pieces: readonly Piece[], locale?: string, date1904 = false) {
  const half = pieces.some((piece) => piece.kind === "date" && /^a/i.test(piece.text));
  const fine = pieces.some((piece) => piece.kind === "date" && piece.text.startsWith("."));
  // Without fractions of a second on show, the clock reads the nearest second.
  const exact = dateFromSerial(value, date1904).getTime();
  const date = new Date(fine ? exact : Math.round(exact / 1000) * 1000);
  const named = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(date);
  const pad = (number: number, length: number) => String(number).padStart(Math.min(2, length), "0");
  const units = pieces.filter((piece) => piece.kind === "date");
  return pieces.map((piece) => {
    if (piece.kind !== "date") return piece.text;
    const text = piece.text.toLowerCase();
    if (text.startsWith("[")) {
      const seconds = Math.round(value * 86_400);
      return pad(Math.floor(text[1] === "h" ? seconds / 3600 : text[1] === "m" ? seconds / 60 : seconds), text.length - 2);
    }
    if (text === "am/pm") return date.getUTCHours() < 12 ? "AM" : "PM";
    if (text === "a/p") return date.getUTCHours() < 12 ? "A" : "P";
    if (text.startsWith(".")) return (date.getUTCMilliseconds() / 1000).toFixed(text.length - 1).slice(1);
    if (text[0] === "y") return text.length > 2 ? String(date.getUTCFullYear()) : String(date.getUTCFullYear()).slice(-2);
    if (text[0] === "d") return text.length > 3 ? named({ weekday: "long" }) : text.length === 3 ? named({ weekday: "short" }) : pad(date.getUTCDate(), text.length);
    if (text[0] === "h") return pad(half ? date.getUTCHours() % 12 || 12 : date.getUTCHours(), text.length);
    if (text[0] === "s") return pad(date.getUTCSeconds(), text.length);
    // An m beside hours or seconds is minutes; anywhere else it is the month.
    const at = units.indexOf(piece);
    if (text.length < 3 && (/^\[?h/i.test(units[at - 1]?.text ?? "") || /^\[?s/i.test(units[at + 1]?.text ?? ""))) return pad(date.getUTCMinutes(), text.length);
    return text.length > 3 ? named({ month: "long" }) : text.length === 3 ? named({ month: "short" }) : pad(date.getUTCMonth() + 1, text.length);
  }).join("");
}

function numberText(value: number, pattern: string, locale?: string) {
  if (/^general$/i.test(pattern)) return generalNumber(value, locale);
  const [digits = "", power] = pattern.split(/E(?=[+-])/i);
  const [left = "", right = ""] = digits.split(".");
  const least = right.replace(/[^0]/g, "").length;
  const most = right.length;
  if (power) return powerOfTen(value, least, most, power.length - 1, power[0] === "+", locale);
  const thousands = /,+$/.exec(left)?.[0].length ?? 0; // commas after the last digit divide by a thousand each
  const whole = left.replace(/[^0]/g, "").length;
  const text = new Intl.NumberFormat(locale, {
    useGrouping: left.slice(0, left.length - thousands).includes(","),
    minimumIntegerDigits: Math.max(1, Math.min(21, whole)),
    minimumFractionDigits: Math.min(20, least),
    maximumFractionDigits: Math.min(20, most),
  }).format(value / 1000 ** thousands);
  return whole ? text : text.replace(/^0(?=\D)/, "").replace(/^0$/, "");
}

/** Renders a number through an Excel format code. */
export function formatWithCode(value: number, code: string, locale?: string, date1904 = false): string {
  // Excel's own short date is written this way in a file and shown the reader's way.
  if (/^(?:m\/d\/yy(?:yy)?|mm-dd-yy)$/i.test(code.trim()))
    return new Intl.DateTimeFormat(locale, { timeZone: "UTC" }).format(dateFromSerial(value, date1904));
  const sections = sectionsOf(code);
  const place = value < 0 && sections.length > 1 ? 1 : value === 0 && sections.length > 2 ? 2 : 0;
  const pieces = piecesOf(sections[place] ?? "");
  if (pieces.some((piece) => piece.kind === "date")) return dateText(value, pieces, locale, date1904);
  const plain = pieces.filter((piece) => piece.kind === "words").map((piece) => piece.text).join("");
  if (plain.trim() === "@") return String(value);
  const percent = /%/.test((sections[place] ?? "").replace(/"[^"]*"?|\\./g, "")) ? 100 : 1;
  const negative = value < 0 && place === 0 ? "-" : "";
  const size = Number((Math.abs(value) * percent).toPrecision(15));
  if (/[#0?]\s*\/\s*[#0-9?]/.test(sections[place] ?? "")) return negative + fractionText(size, /\/\s*[?#0]{2,}/.test(sections[place]!) ? 99 : 9);
  let shown = false;
  return negative + pieces.map((piece) => {
    if (piece.kind === "words") return piece.text;
    if (shown) return ""; // digits split by words, as in a phone number, are read once
    shown = true;
    return numberText(size, piece.text, locale);
  }).join("");
}
