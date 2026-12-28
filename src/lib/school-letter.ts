/*
 * The letter a visitor sends to someone at their school from the landing
 * pages. The page writes it in front of them and /api/contact/school sends the
 * same one, so what they see is what arrives.
 */

export type SchoolLetter = {
  /** Who it is for, as the visitor calls them. */
  to: string;
  school: string;
  /** The visitor's own name. */
  from: string;
};

export const LETTER_SUBJECT = "Could our class try Spectra?";
export const LETTER_LIMITS = { to: 60, school: 90, from: 60, email: 254 } as const;

/** The letter as paragraphs of words and blanks; a blank is one of the visitor's answers. */
export const LETTER: readonly (readonly (string | { blank: keyof SchoolLetter })[])[] = [
  ["Hi ", { blank: "to" }, "!"],
  ["I found Spectra. It keeps everything for a piece of work in one place: the instructions, my files, my draft and what to do next."],
  ["I'd like to use it for my work at ", { blank: "school" }, ". Could our class try it?"],
  [{ blank: "from" }],
];

export const letterParagraphs = (letter: SchoolLetter) =>
  LETTER.map((parts) => parts.map((part) => (typeof part === "string" ? part : letter[part.blank])).join(""));

/** A name of a person or a school: letters, figures and the marks names have. Nothing that could be a link. */
const NAME = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .,'’&()\-–]*$/u;
const LINKISH = /https?:|www\.|[\p{L}\p{N}]\.[\p{L}]{2,}/iu;

export function nameProblem(value: string, limit: number) {
  const name = value.trim();
  if (!name) return "missing" as const;
  return name.length > limit || !NAME.test(name) || LINKISH.test(name) ? ("odd" as const) : null;
}

export const looksLikeEmail = (value: string) => value.length <= LETTER_LIMITS.email && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/.test(value);
