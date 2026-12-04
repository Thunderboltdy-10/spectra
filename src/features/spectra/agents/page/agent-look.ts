import {
  Beaker,
  BookOpen,
  FilePenLine,
  FlaskConical,
  GraduationCap,
  MessageCircleQuestion,
  ShieldCheck,
  Sprout,
  type GlyphIcon,
} from "@/components/icons/glyph-icons";

/*
 * How one agent the school made looks everywhere it shows (its shelf card,
 * its page, the island): a glyph and an ink, both picked from its id so they
 * stay the same between visits.
 */

const GLYPHS: readonly GlyphIcon[] = [FlaskConical, FilePenLine, BookOpen, Sprout, GraduationCap, Beaker, MessageCircleQuestion, ShieldCheck];

const LOOKS = [
  { ink: "var(--ink-green)", fill: "var(--hue-green)" },
  { ink: "var(--ink-orange)", fill: "var(--hue-orange)" },
  { ink: "var(--ink-violet)", fill: "var(--hue-violet)" },
  { ink: "var(--ink-blue)", fill: "var(--hue-blue)" },
] as const;

/** A stable number for an agent, so it keeps its glyph and ink between visits. */
function signature(value: string) {
  let result = 0;
  for (let index = 0; index < value.length; index += 1) result = (result * 31 + value.charCodeAt(index)) >>> 0;
  return result;
}

export function agentLook(id: string) {
  const mark = signature(id);
  return { Glyph: GLYPHS[mark % GLYPHS.length]!, ...LOOKS[mark % LOOKS.length]! };
}
