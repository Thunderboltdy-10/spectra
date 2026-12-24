import type { DocxStyleCatalogue, DocxStyleEntry } from "../lenses/projection-contracts";

/**
 * A Word document's own look, as CSS for the page that shows it. The default
 * paragraph style sets the page's type, each heading level takes its heading
 * style, and a paragraph that carries a style id (`data-style`) takes that
 * style. Text the writer types then reads as Word would show it.
 *
 * Every selector is wrapped in `:where()`, so the page's structural rules and
 * a paragraph's own inline spacing still win; the sheet only replaces Spectra's
 * prose defaults.
 */

const SERIF = /cambria|times|georgia|garamond|book antiqua|palatino|baskerville|caslon|minion|stix|caladea|tinos|serif|constantia|century|bodoni|didot|charter|crimson|libre baskerville|merriweather|noto serif|sylfaen/i;
const MONO = /courier|consolas|mono|menlo|lucida console|cousine|source code/i;

/**
 * Open fonts with the same metrics as Word's, tried after the font itself.
 * Each is served by Spectra under a variable the document page defines
 * (`word-fonts.ts`); Figtree is the interface's own face.
 */
const METRIC_TWINS: Record<string, string> = {
  calibri: "var(--word-font-carlito)",
  cambria: "var(--word-font-caladea)",
  "times new roman": "var(--word-font-tinos)",
  arial: "var(--word-font-arimo)",
  helvetica: "var(--word-font-arimo)",
  "courier new": "var(--word-font-cousine)",
  courier: "var(--word-font-cousine)",
  aptos: "var(--font-figtree)",
  "aptos display": "var(--font-figtree)",
};

const SAFE_FAMILY = /^[\p{L}\p{M}\p{N} ._&'+-]{1,80}$/u;

/** A CSS family list for a Word font: the font, its open twin, then the generic family. */
export function wordFontStack(family: string | undefined) {
  if (!family || !SAFE_FAMILY.test(family)) return undefined;
  const generic = MONO.test(family) ? "monospace" : SERIF.test(family) ? "serif" : "sans-serif";
  const twin = METRIC_TWINS[family.toLocaleLowerCase()];
  return [`"${family.replace(/"/g, "")}"`, ...(twin ? [twin] : []), generic].join(", ");
}

const SAFE_COLOR = /^[0-9a-f]{6}$/i;

/**
 * Word's "single" spacing is the font's own line, ascent, descent and gap, over
 * its size. Pages only come out as long as Word's when each font brings its own.
 */
const SINGLE_LINES: Record<string, number> = {
  calibri: 1.2207,
  cambria: 1.1724,
  "times new roman": 1.1499,
  arial: 1.1499,
  helvetica: 1.1499,
  "courier new": 1.1328,
  georgia: 1.1362,
  verdana: 1.2153,
  tahoma: 1.207,
  garamond: 1.125,
  "segoe ui": 1.3301,
  "trebuchet ms": 1.1611,
};
const singleLine = (family: string | undefined) => SINGLE_LINES[family?.toLocaleLowerCase() ?? ""] ?? 1.17;

function declarations(style: DocxStyleEntry, base?: DocxStyleEntry) {
  const lines: string[] = [];
  const single = singleLine(style.fontFamily ?? base?.fontFamily);
  if (base && single !== singleLine(base.fontFamily)) lines.push(`--single-line: ${single}`);
  const font = wordFontStack(style.fontFamily);
  if (font && style.fontFamily !== base?.fontFamily) lines.push(`font-family: ${font}`);
  if (style.fontSizePoints && style.fontSizePoints !== base?.fontSizePoints) lines.push(`font-size: ${style.fontSizePoints}pt`);
  if (style.bold !== base?.bold) lines.push(`font-weight: ${style.bold ? 700 : 400}`);
  if (style.italic !== base?.italic) lines.push(`font-style: ${style.italic ? "italic" : "normal"}`);
  if (style.allCaps !== base?.allCaps) lines.push(`text-transform: ${style.allCaps ? "uppercase" : "none"}`);
  if (style.smallCaps !== base?.smallCaps) lines.push(`font-variant-caps: ${style.smallCaps ? "small-caps" : "normal"}`);
  if (style.alignment !== base?.alignment)
    lines.push(`text-align: ${style.alignment === "distribute" ? "justify" : style.alignment ?? "left"}`);
  if (style.lineHeightPoints) lines.push(`line-height: ${style.lineHeightPoints}pt`);
  else if (!base || style.lineSpacing !== base.lineSpacing || base.lineHeightPoints || single !== singleLine(base.fontFamily))
    lines.push(`line-height: ${((style.lineSpacing ?? 1) * single).toFixed(3)}`);
  if (style.spacingBeforePoints !== base?.spacingBeforePoints || !base) lines.push(`margin-top: ${style.spacingBeforePoints ?? 0}pt`);
  if (style.spacingAfterPoints !== base?.spacingAfterPoints || !base) lines.push(`margin-bottom: ${style.spacingAfterPoints ?? 0}pt`);
  if (style.indentLeftPoints !== base?.indentLeftPoints) lines.push(`margin-left: ${style.indentLeftPoints ?? 0}pt`);
  if (style.firstLineIndentPoints !== base?.firstLineIndentPoints) lines.push(`text-indent: ${style.firstLineIndentPoints ?? 0}pt`);
  const rule = style.ruleBelow;
  if (rule) lines.push(`border-bottom: ${rule.widthPoints}pt solid ${rule.color && SAFE_COLOR.test(rule.color) ? `#${rule.color}` : "currentColor"}`, `padding-bottom: ${rule.spacePoints}pt`);
  return lines;
}

function colorRules(selector: string, color: string | undefined) {
  if (!color || !SAFE_COLOR.test(color) || /^0{6}$/.test(color)) return [];
  return [
    `${selector} { color: #${color}; }`,
    // A dark page keeps Word's hue but stays readable.
    `:where(.dark) ${selector} { color: color-mix(in oklab, #${color} 45%, var(--text-primary)); }`,
  ];
}

const HEADING_TAGS: Record<string, string> = {
  heading1: "h1",
  heading2: "h2",
  heading3: "h3",
  heading4: "h4",
  heading5: "h5",
  heading6: "h6",
};

/**
 * The style sheet for one Word document's page. `scope` selects the page's
 * editor. A document made here writes its quotes in its Quote style, so its
 * page draws them so (`ownQuotes`); one opened from Word writes them with a line.
 */
export function wordStyleSheet(catalogue: DocxStyleCatalogue | undefined, scope: string, { ownQuotes = false } = {}) {
  const base = catalogue?.paragraph[catalogue.defaultStyleId];
  if (!catalogue || !base) return "";
  const rules: string[] = [];
  const root = `:where(${scope})`;
  const font = wordFontStack(base.fontFamily);
  const leading = base.lineHeightPoints ? `${base.lineHeightPoints}pt` : ((base.lineSpacing ?? 1) * singleLine(base.fontFamily)).toFixed(3);
  rules.push(
    `${root} { ${[
      ...(font ? [`--prose-font: ${font}`, `--prose-heading-font: ${font}`, `font-family: ${font}`] : []),
      ...(base.fontSizePoints ? [`--prose-size: ${base.fontSizePoints}pt`, `font-size: ${base.fontSizePoints}pt`] : []),
      `--prose-leading: ${leading}`,
      `--single-line: ${singleLine(base.fontFamily)}`,
      `--paragraph-before: ${base.spacingBeforePoints ?? 0}pt`,
      `--paragraph-after: ${base.spacingAfterPoints ?? 0}pt`,
      `line-height: ${leading}`,
    ].join("; ")}; }`,
  );
  rules.push(`${root} :where(p, li > p) { ${declarations(base).join("; ")}; }`);
  // A list's space is its paragraphs' own; one that closes up keeps only the space after its last item.
  rules.push(`${root} :where(ul, ol, li) { margin: 0; }`);
  rules.push(`${root} li > p[data-close-up] { margin-top: 0 !important; margin-bottom: 0 !important; }`);
  rules.push(`${root} > :where(ul, ol):has(> li > p[data-close-up]) { margin-top: var(--paragraph-before); margin-bottom: var(--paragraph-after); }`);
  rules.push(`${root} :where(li)::marker { color: inherit; }`);
  // The paragraphs in a table's cells take its style's spacing: none and single lines in Word's own
  // "Table Grid", which a table made here is given too.
  rules.push(`${root} :where(td, th) > :where(p) { margin-top: var(--cell-before, 0pt); margin-bottom: var(--cell-after, 0pt); line-height: var(--cell-line, var(--single-line)); }`);
  // Word's table lines are the text's colour, not a soft rule, and a header
  // row carries no fill Word didn't give it.
  rules.push(`${root} { --word-line: color-mix(in oklab, var(--text-primary) 72%, transparent); }`);
  rules.push(`${root} :where(td, th) { border-color: var(--word-line); padding: var(--cell-padding, 0 5.4pt); }`);
  rules.push(`${root} :where(th) { background: transparent; }`);
  rules.push(...colorRules(`${root} :where(p)`, base.color));
  const seen = new Set<string>();
  for (const [id, style] of Object.entries(catalogue.paragraph)) {
    const heading = style.role ? HEADING_TAGS[style.role] : undefined;
    if (heading && !seen.has(heading)) {
      seen.add(heading);
      const selector = `${root} :where(${heading})`;
      rules.push(`${selector} { letter-spacing: normal; ${declarations({ bold: false, italic: false, ...style }).join("; ")}; }`);
      rules.push(...colorRules(selector, style.color));
    }
    if (id === catalogue.defaultStyleId || !/^[\p{L}\p{N}_ .-]{1,200}$/u.test(id)) continue;
    const selector = `${root} :where(p[data-style="${id}"])`;
    const own = declarations(style, base);
    if (own.length) rules.push(`${selector} { ${own.join("; ")}; }`);
    if (ownQuotes && style.role === "quote" && !seen.has("blockquote")) {
      seen.add("blockquote");
      rules.push(`${root} :where(blockquote) { margin: 0; padding: 0; border: 0; color: inherit; }`);
      if (own.length) rules.push(`${root} :where(blockquote) > :where(p) { ${own.join("; ")}; }`);
      rules.push(...colorRules(`${root} :where(blockquote) > :where(p)`, style.color));
    }
    rules.push(...colorRules(selector, style.color));
  }
  return rules.join("\n");
}
