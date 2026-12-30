/*
 * Pictures the AI puts on a board: a figure it drew (SVG) or a picture from
 * the web. Both are shown as images, never inlined, so a figure cannot run or
 * reach anything; what is kept is tidied besides.
 */

/** Past this a figure is refused: a board figure is a diagram, not an archive. */
export const MAX_BOARD_FIGURE_CHARS = 60_000;

/** A picture written into the drawing itself, such as a graph's thousands of points. */
const PICTURE_WITHIN = /^data:image\/(?:png|jpeg);base64,[a-z0-9+/=\s]+$/i;

/** A picture on the web, over https. */
export const boardWebPicture = (value: unknown): value is string =>
  typeof value === "string" && /^https:\/\/[^\s"<>]+$/i.test(value.trim()) && value.length <= 2_048;

/**
 * The figure as kept: one `<svg>` with a viewBox, without scripts, embedded
 * documents, handlers or outside addresses (pictures over https excepted).
 * Throws a sentence the author can act on.
 */
export function cleanBoardFigure(markup: unknown): { svg: string; width: number; height: number } {
  if (typeof markup !== "string" || !markup.trim()) throw new Error("svg is empty.");
  if (markup.length > MAX_BOARD_FIGURE_CHARS) throw new Error(`svg is longer than ${MAX_BOARD_FIGURE_CHARS.toLocaleString("en")} characters: draw it more simply.`);
  let svg = markup.trim().replace(/^<\?xml[^>]*>\s*/i, "");
  if (!/^<svg[\s>]/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) throw new Error("svg must be one <svg>…</svg> element.");
  const viewBox = /\bviewBox\s*=\s*["']\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(svg.slice(0, svg.indexOf(">") + 1));
  const width = Number(viewBox?.[3]), height = Number(viewBox?.[4]);
  if (!viewBox || !(width > 0) || !(height > 0)) throw new Error('svg needs a viewBox, such as viewBox="0 0 640 400".');
  svg = svg
    .replace(/<(script|foreignObject|iframe|style)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(script|foreignObject|iframe|style)\b[^>]*\/>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    // Inside the figure, addresses point at its own parts; only an <image> may show a web picture or one written into it.
    .replace(/<([a-z][\w:-]*)(\s[^>]*)?>/gi, (_tag, name: string, attributes = "") =>
      `<${name}${String(attributes).replace(/\s(?:xlink:)?href\s*=\s*("([^"]*)"|'([^']*)')/gi, (attribute, _quoted, double, single) => {
        const value = String(double ?? single ?? "").trim();
        return value.startsWith("#") || (name.toLowerCase() === "image" && (boardWebPicture(value) || PICTURE_WITHIN.test(value))) ? attribute : "";
      })}>`)
    .replace(/url\(\s*['"]?\s*(?!#)[^)]*\)/gi, "none")
    .replace(/(?:java|vb)script:/gi, "");
  if (!/^<svg[^>]*\sxmlns\s*=/i.test(svg)) svg = svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return { svg, width, height };
}

/** What an image node from the AI shows, as an address an <img> can load. */
export function boardPictureSource(content: unknown): string | undefined {
  if (!content || typeof content !== "object") return undefined;
  const { figure, url } = content as { figure?: unknown; url?: unknown };
  if (typeof figure === "string" && figure.length <= MAX_BOARD_FIGURE_CHARS && /^<svg[\s>]/i.test(figure))
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(figure)}`;
  return boardWebPicture(url) ? url.trim() : undefined;
}
