import type { PaperPage } from "./paper-cut";

/*
 * A drawn page as a real SVG: boxes, words, lines and pictures, nothing that
 * needs a browser inside it, so Word, PowerPoint and drawing programs show it
 * as it is. What has no shape of its own in SVG (a texture, a soft shadow) is
 * left off; the picture beside it has it.
 */

export type PageSvg = { svg: string; width: number; height: number; /** Equations are set in fonts of their own: a program that can't load them shows others. */ equations: boolean };

const XHTML = "http://www.w3.org/1999/xhtml";
const n = (value: number) => String(Math.round(value * 100) / 100);
const escapeXml = (value: string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Any colour the page can name, as red, green, blue and how solid: other programs know no other way. */
function colours() {
  const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
  const known = new Map<string, { rgb: string; alpha: number }>();
  return (value: string) => {
    const kept = known.get(value);
    if (kept) return kept;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = "#000000";
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    const [red = 0, green = 0, blue = 0, alpha = 0] = context.getImageData(0, 0, 1, 1).data;
    const made = { rgb: `rgb(${red},${green},${blue})`, alpha: alpha / 255 };
    known.set(value, made);
    return made;
  };
}

const SHAPE_STYLES = ["fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity", "font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline", "letter-spacing", "paint-order"];
const PLAIN: Record<string, string> = { "fill-opacity": "1", "stroke-opacity": "1", "stroke-dasharray": "none", "stroke-linecap": "butt", "stroke-linejoin": "miter", "fill-rule": "nonzero", opacity: "1", "text-anchor": "start", "dominant-baseline": "auto", "letter-spacing": "normal", "paint-order": "normal" };

/** A picture element as data: a PNG or JPEG as it is drawn, sharp enough for print. */
async function pictureData(image: HTMLImageElement | HTMLCanvasElement, width: number, height: number): Promise<string | null> {
  try {
    if (image instanceof HTMLCanvasElement) return image.toDataURL("image/png");
    const natural = { width: image.naturalWidth || width, height: image.naturalHeight || height };
    const drawing = /svg/i.test(image.currentSrc.slice(0, 40)) || !image.naturalWidth;
    const scale = drawing ? Math.min(4, (width * 3) / natural.width) : Math.min(1, (width * 4) / natural.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(natural.width * scale));
    canvas.height = Math.max(1, Math.round(natural.height * scale));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

/** Where a font's letters stand in the height of a line of it. */
function baselines() {
  const context = document.createElement("canvas").getContext("2d")!;
  const known = new Map<string, number>();
  return (style: CSSStyleDeclaration) => {
    const font = `${style.fontStyle} ${style.fontWeight} 100px ${style.fontFamily}`;
    let share = known.get(font);
    if (share === undefined) {
      context.font = font;
      const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = context.measureText("x");
      share = up + down > 0 ? up / (up + down) : 0.8;
      known.set(font, share);
    }
    return share;
  };
}

type Line = { text: string; box: { x: number; y: number; width: number; height: number } };

/** The words of a text node, a run for each line they are on. */
function linesOf(node: Text, transform: string): Line[] {
  const range = document.createRange(), lines: Line[] = [];
  const cased = (text: string) => (transform === "uppercase" ? text.toUpperCase() : transform === "lowercase" ? text.toLowerCase() : transform === "capitalize" ? text.replace(/(^|\s)\p{L}/gu, (letter) => letter.toUpperCase()) : text);
  const put = (text: string, from: number, to: number) => {
    range.setStart(node, from);
    range.setEnd(node, to);
    const boxes = [...range.getClientRects()].filter((box) => box.width > 0.01 && box.height > 0.01);
    if (!boxes.length) return;
    if (boxes.length > 1 && text.length > 1) {
      // A word broken over lines: letter by letter.
      let at = from;
      for (const letter of text) { put(letter, at, at + letter.length); at += letter.length; }
      return;
    }
    const { x, y, width, height } = boxes[0]!;
    const last = lines.at(-1);
    if (last && Math.abs(last.box.y - y) < 1 && Math.abs(last.box.height - height) < 1 && x >= last.box.x + last.box.width - 1) {
      const space = x - (last.box.x + last.box.width) > height * 0.08;
      last.text += (space ? " " : "") + cased(text);
      last.box.width = x + width - last.box.x;
    } else lines.push({ text: cased(text), box: { x, y, width, height } });
  };
  for (const found of (node.nodeValue ?? "").matchAll(/\S+/g)) put(found[0], found.index, found.index + found[0].length);
  return lines;
}

/** Fonts the page's words are set in, as rules an SVG can carry inside itself. */
export async function carriedFonts(families: ReadonlySet<string>): Promise<string> {
  const wanted = new Set([...families].flatMap((list) => list.split(",").map((name) => name.trim().replace(/^["']|["']$/g, ""))));
  const rules: CSSFontFaceRule[] = [];
  const look = (list: CSSRuleList) => {
    for (const rule of list) {
      if (rule instanceof CSSFontFaceRule) rules.push(rule);
      else if ("cssRules" in rule) look(rule.cssRules as CSSRuleList);
    }
  };
  for (const sheet of document.styleSheets) try { look(sheet.cssRules); } catch { /* a sheet of another site */ }
  const latin = (rule: CSSFontFaceRule) => { const range = rule.style.getPropertyValue("unicode-range"); return !range || /U\+0(?:000)?-0?0?FF/i.test(range); };
  const made = await Promise.all(rules.filter((rule) => wanted.has(rule.style.getPropertyValue("font-family").replace(/^["']|["']$/g, "")) && latin(rule)).map(async (rule) => {
    const source = /url\(["']?([^"')]+)["']?\)/.exec(rule.style.getPropertyValue("src"))?.[1];
    if (!source) return "";
    try {
      const bytes = await (await fetch(new URL(source, rule.parentStyleSheet?.href ?? window.location.href))).blob();
      const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(bytes); });
      const said = (name: string) => { const value = rule.style.getPropertyValue(name); return value ? `${name}:${value};` : ""; };
      return `@font-face{font-family:${rule.style.getPropertyValue("font-family")};src:url(${data});${said("font-weight")}${said("font-style")}}`;
    } catch {
      return "";
    }
  }));
  return made.join("");
}

const isOn = (style: CSSStyleDeclaration) => style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0.01;

/** The numbers or bullets of a list, which no element holds. */
function marker(element: HTMLElement, style: CSSStyleDeclaration): string | null {
  if (style.display !== "list-item" || style.listStyleType === "none") return null;
  if (/^(?:disc|circle|square)$/.test(style.listStyleType)) return "•";
  const list = element.parentElement as HTMLOListElement | null;
  const place = (list?.start ?? 1) + [...(list?.children ?? [])].filter((child) => child.tagName === "LI").indexOf(element);
  const letters = (count: number): string => (count > 26 ? letters(Math.floor((count - 1) / 26)) : "") + String.fromCharCode(97 + ((count - 1) % 26));
  return `${/alpha|latin/.test(style.listStyleType) ? letters(place) : place}.`;
}

export async function pageSvg({ element: page, width, height }: PaperPage, options: { fonts?: boolean } = {}): Promise<PageSvg> {
  const colour = colours(), baseline = baselines();
  const families = new Set<string>();
  const defs: string[] = [];
  let equations = false;

  // Turned and scaled things are measured lying straight and turned again in the drawing.
  const turned = new Map<HTMLElement, { matrix: string; origin: string; inline: string }>();
  for (const element of [page, ...page.querySelectorAll<HTMLElement>("*")]) {
    if (element.namespaceURI !== XHTML) continue;
    const style = getComputedStyle(element);
    if (element !== page && style.transform !== "none") turned.set(element, { matrix: style.transform, origin: style.transformOrigin, inline: element.style.transform });
  }
  turned.forEach((_, element) => element.style.setProperty("transform", "none", "important"));

  try {
    const frame = page.getBoundingClientRect();
    const place = (box: { x: number; y: number }) => ({ x: box.x - frame.x, y: box.y - frame.y });
    const paint = (name: "fill" | "stroke", value: string) => {
      const { rgb, alpha } = colour(value);
      return alpha < 0.004 ? null : `${name}="${rgb}"${alpha < 0.996 ? ` ${name}-opacity="${n(alpha)}"` : ""}`;
    };

    const inlineSvg = (source: SVGSVGElement): string => {
      const box = source.getBoundingClientRect(), at = place(box);
      if (!box.width || !box.height) return "";
      const copy = source.cloneNode(true) as SVGSVGElement;
      const from = [source, ...source.querySelectorAll<SVGElement>("*")], to = [copy, ...copy.querySelectorAll<SVGElement>("*")];
      from.forEach((element, index) => {
        const target = to[index]!, style = getComputedStyle(element);
        target.removeAttribute("class");
        target.removeAttribute("style");
        if (element.closest("defs") && !/^(?:path|circle|rect|polygon|line|g|stop)$/i.test(element.tagName)) return;
        if (style.display === "none" || style.visibility === "hidden") return void target.setAttribute("display", "none");
        for (const name of SHAPE_STYLES) {
          const value = style.getPropertyValue(name);
          if (!value || value === PLAIN[name]) continue;
          if (name === "fill" || name === "stroke") {
            if (value === "none" || value.startsWith("url(")) target.setAttribute(name, value.replace(/["']/g, ""));
            else {
              const { rgb, alpha } = colour(value);
              target.setAttribute(name, alpha < 0.004 ? "none" : rgb);
              if (alpha < 0.996) target.setAttribute(`${name}-opacity`, n(alpha * (Number(style.getPropertyValue(`${name}-opacity`)) || 1)));
            }
          } else if (!(name.endsWith("-opacity") && target.hasAttribute(name))) target.setAttribute(name, name === "font-family" ? value.replace(/"/g, "'") : value);
        }
        if (/^(?:text|tspan)$/i.test(element.tagName)) families.add(style.fontFamily);
      });
      copy.querySelectorAll("foreignObject, script, title, desc").forEach((node) => node.remove());
      copy.setAttribute("x", n(at.x));
      copy.setAttribute("y", n(at.y));
      copy.setAttribute("width", n(box.width));
      copy.setAttribute("height", n(box.height));
      if (getComputedStyle(source).overflow === "visible") copy.setAttribute("overflow", "visible");
      return new XMLSerializer().serializeToString(copy);
    };

    const words = (text: string, box: Line["box"], style: CSSStyleDeclaration, zoom: number, line: string, exact = true) => {
      const fill = paint("fill", style.color);
      if (!fill || !text.trim()) return "";
      families.add(style.fontFamily);
      const at = place(box), y = at.y + box.height * baseline(style), size = parseFloat(style.fontSize) * zoom;
      const face = `font-family="${escapeXml(style.fontFamily.replace(/"/g, "'"))}" font-size="${n(size)}"${style.fontWeight !== "400" ? ` font-weight="${style.fontWeight}"` : ""}${style.fontStyle !== "normal" ? ` font-style="italic"` : ""}`;
      const under = [...(line.includes("underline") ? [y + size * 0.12] : []), ...(line.includes("line-through") ? [y - size * 0.28] : [])]
        .map((down) => `<line x1="${n(at.x)}" y1="${n(down)}" x2="${n(at.x + box.width)}" y2="${n(down)}" ${paint("stroke", style.color)} stroke-width="${n(Math.max(0.7, size / 16))}"/>`).join("");
      // Another font is as wide as the one it stands in for.
      return `<text xml:space="preserve" x="${n(at.x)}" y="${n(y)}" ${face} ${fill}${exact && text.length > 1 ? ` textLength="${n(box.width)}" lengthAdjust="spacingAndGlyphs"` : ""}>${escapeXml(text)}</text>${under}`;
    };

    const walk = async (element: HTMLElement, decoration: string): Promise<string> => {
      const style = getComputedStyle(element);
      if (!isOn(style) || element.matches(".katex-mathml, .sr-only, script, style, iframe")) return "";
      if (element.classList.contains("katex")) equations = true;
      const box = element.getBoundingClientRect(), at = place(box);
      const zoom = (element as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom ?? 1;
      let out = "";
      const radius = Math.min(parseFloat(style.borderTopLeftRadius) || 0, box.width / 2, box.height / 2) * (style.borderTopLeftRadius.endsWith("%") ? 0 : zoom) || (style.borderTopLeftRadius.endsWith("%") ? (Math.min(box.width, box.height) * parseFloat(style.borderTopLeftRadius)) / 100 : 0);
      const round = radius > 0.5 ? ` rx="${n(radius)}"` : "";
      if (style.display !== "contents" && box.width > 0 && box.height > 0) {
        const fill = paint("fill", style.backgroundColor);
        const sides = (["Top", "Right", "Bottom", "Left"] as const).map((side) => ({ width: style[`border${side}Style`] === "none" ? 0 : parseFloat(style[`border${side}Width`]) * zoom, colour: style[`border${side}Color`], dashed: /dashed|dotted/.test(style[`border${side}Style`]) }));
        const [first] = sides as [typeof sides[number]];
        const even = sides.every((side) => side.width === first.width && side.colour === first.colour);
        const stroke = even && first.width > 0 ? paint("stroke", first.colour) : null;
        if (fill || stroke) {
          const half = stroke ? first.width / 2 : 0;
          out += `<rect x="${n(at.x + half)}" y="${n(at.y + half)}" width="${n(Math.max(0, box.width - half * 2))}" height="${n(Math.max(0, box.height - half * 2))}"${round} ${fill ?? 'fill="none"'}${stroke ? ` ${stroke} stroke-width="${n(first.width)}"${first.dashed ? ' stroke-dasharray="4 3"' : ""}` : ""}/>`;
        }
        if (!even) sides.forEach((side, index) => {
          const edge = side.width > 0 ? paint("fill", side.colour) : null;
          if (!edge) return;
          const lying = index % 2 === 0;
          out += `<rect x="${n(index === 1 ? at.x + box.width - side.width : at.x)}" y="${n(index === 2 ? at.y + box.height - side.width : at.y)}" width="${n(lying ? box.width : side.width)}" height="${n(lying ? side.width : box.height)}" ${edge}/>`;
        });
      }
      const line = style.display.startsWith("inline-") ? style.textDecorationLine : `${decoration} ${style.textDecorationLine}`;
      let inside = "";
      if (element instanceof HTMLImageElement || element instanceof HTMLCanvasElement) {
        const data = await pictureData(element, box.width, box.height);
        const fit = style.objectFit === "cover" ? "xMidYMid slice" : style.objectFit === "fill" ? "none" : "xMidYMid meet";
        if (data) inside += `<image href="${data}" x="${n(at.x)}" y="${n(at.y)}" width="${n(box.width)}" height="${n(box.height)}" preserveAspectRatio="${fit}"/>`;
      } else if (element instanceof HTMLInputElement && element.type === "checkbox") {
        if (element.checked) inside += `<path d="M${n(at.x + box.width * 0.22)} ${n(at.y + box.height * 0.52)} l${n(box.width * 0.2)} ${n(box.height * 0.22)} l${n(box.width * 0.36)} ${n(-box.height * 0.46)}" fill="none" stroke="rgb(40,40,40)" stroke-width="1.8"/>`;
      } else {
        const bullet = marker(element, style);
        if (bullet) {
          const start = document.createRange();
          start.selectNodeContents(element);
          const near = start.getClientRects()[0];
          const size = parseFloat(style.fontSize) * zoom, high = Math.min(near?.height ?? size * 1.3, size * 1.4);
          if (near) inside += words(bullet, { x: near.x - size * (bullet === "•" ? 1 : 0.45 + bullet.length * 0.5), y: near.y, width: 0, height: high }, style, zoom, "", false);
        }
        const children = [...element.childNodes].map((node, index) => ({ node, index, over: node instanceof HTMLElement && getComputedStyle(node).position !== "static" ? Number(getComputedStyle(node).zIndex) || 0 : 0 }));
        for (const { node } of children.sort((left, right) => left.over - right.over || left.index - right.index)) {
          if (node instanceof Text) for (const run of linesOf(node, style.textTransform)) inside += words(run.text, run.box, style, zoom, line);
          else if (node instanceof SVGSVGElement) inside += isOn(getComputedStyle(node)) ? inlineSvg(node) : "";
          else if (node instanceof HTMLElement) inside += await walk(node, line);
        }
      }
      if (inside && element !== page && /hidden|clip/.test(`${style.overflowX} ${style.overflowY}`) && box.width > 0 && box.height > 0 && (element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1 || radius > 0.5)) {
        const id = `c${defs.length}`;
        defs.push(`<clipPath id="${id}"><rect x="${n(at.x)}" y="${n(at.y)}" width="${n(box.width)}" height="${n(box.height)}"${round}/></clipPath>`);
        inside = `<g clip-path="url(#${id})">${inside}</g>`;
      }
      out += inside;
      const turn = turned.get(element);
      if (out && turn) {
        const [across = 0, down = 0] = turn.origin.split(" ").map(parseFloat);
        const numbers = /^matrix\(([^)]+)\)/.exec(turn.matrix)?.[1];
        if (numbers) out = `<g transform="translate(${n(at.x + across)} ${n(at.y + down)}) matrix(${numbers.split(",").map((value) => String(Math.round(Number(value) * 1e5) / 1e5)).join(" ")}) translate(${n(-at.x - across)} ${n(-at.y - down)})">${out}</g>`;
      }
      const mixed = style.mixBlendMode !== "normal" ? ` style="mix-blend-mode:${style.mixBlendMode}"` : "";
      if (out && (Number(style.opacity) < 0.995 || mixed)) out = `<g opacity="${n(Number(style.opacity))}"${mixed}>${out}</g>`;
      return out;
    };

    const body = await walk(page, "");
    const fonts = options.fonts ? await carriedFonts(families) : "";
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}">${defs.length || fonts ? `<defs>${fonts ? `<style>${escapeXml(fonts)}</style>` : ""}${defs.join("")}</defs>` : ""}${body}</svg>`,
      width, height, equations,
    };
  } finally {
    turned.forEach(({ inline }, element) => { element.style.removeProperty("transform"); if (inline) element.style.transform = inline; });
  }
}
