/**
 * The OneNote page XML the Bridge packages, read and written in the same
 * canonical form `bridge-core/src/onenote/xml.rs` produces: attributes
 * sorted by name, text escaped (no CDATA), the `one:` and `spectra:` prefixes
 * fixed and declared once on the root. Parsing then serialising a package
 * page gives back the same characters, so an untouched element can be copied
 * into a change set exactly as OneNote wrote it.
 *
 * Pure: no DOM, no Node APIs. Accepts only what the canonical writer emits
 * plus the XML declaration, comments and CDATA, which is all a step needs.
 */

export const ONE_NS = "http://schemas.microsoft.com/office/onenote/2013/onenote";
export const SPECTRA_NS = "urn:spectra:onenote-package:1";

export type XmlNode = XmlElement | string;
export type XmlElement = { name: string; attrs: Record<string, string>; children: XmlNode[] };

export class OnenoteXmlError extends Error {
  code = "ONENOTE_XML_INVALID";
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };

function decode(value: string) {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (match, entity: string) => {
    if (entity.startsWith("#x")) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith("#")) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
    return entities[entity] ?? match;
  });
}

export function parseXml(source: string): XmlElement {
  let at = 0;
  const length = source.length;
  const fail = (message: string): never => {
    throw new OnenoteXmlError(`${message} at ${at}`);
  };
  const skipMisc = () => {
    for (;;) {
      while (at < length && /\s/.test(source[at]!)) at += 1;
      if (source.startsWith("<?", at)) {
        const end = source.indexOf("?>", at);
        if (end < 0) fail("unterminated declaration");
        at = end + 2;
      } else if (source.startsWith("<!--", at)) {
        const end = source.indexOf("-->", at);
        if (end < 0) fail("unterminated comment");
        at = end + 3;
      } else if (source.startsWith("<!DOCTYPE", at)) {
        fail("document types are not accepted");
      } else return;
    }
  };
  const readName = () => {
    const start = at;
    while (at < length && /[^\s/>=]/.test(source[at]!)) at += 1;
    if (start === at) fail("expected a name");
    return source.slice(start, at);
  };
  const element = (): XmlElement => {
    if (source[at] !== "<") fail("expected an element");
    at += 1;
    const name = readName();
    const attrs: Record<string, string> = {};
    for (;;) {
      while (at < length && /\s/.test(source[at]!)) at += 1;
      if (source.startsWith("/>", at)) {
        at += 2;
        return { name, attrs, children: [] };
      }
      if (source[at] === ">") {
        at += 1;
        break;
      }
      const key = readName();
      while (/\s/.test(source[at] ?? "")) at += 1;
      if (source[at] !== "=") fail("expected =");
      at += 1;
      while (/\s/.test(source[at] ?? "")) at += 1;
      const quote = source[at];
      if (quote !== "\"" && quote !== "'") fail("expected a quoted value");
      const end = source.indexOf(quote!, at + 1);
      if (end < 0) fail("unterminated attribute");
      attrs[key] = decode(source.slice(at + 1, end));
      at = end + 1;
    }
    const children: XmlNode[] = [];
    let text = "";
    const flush = () => {
      if (!text) return;
      // Whitespace between elements carries nothing in OneNote XML, except
      // inside a run of text.
      if (text.trim() || name === "one:T") children.push(text.replace(/\r\n/g, "\n"));
      text = "";
    };
    for (;;) {
      if (at >= length) fail(`unterminated ${name}`);
      if (source.startsWith("</", at)) {
        flush();
        at += 2;
        const closing = readName();
        if (closing !== name) fail(`mismatched </${closing}>`);
        while (/\s/.test(source[at] ?? "")) at += 1;
        if (source[at] !== ">") fail("expected >");
        at += 1;
        // An empty run written open and closed stays so: the canonical writer
        // keeps the empty text node it holds.
        if (name === "one:T" && !children.length) children.push("");
        return { name, attrs, children };
      }
      if (source.startsWith("<![CDATA[", at)) {
        const end = source.indexOf("]]>", at);
        if (end < 0) fail("unterminated CDATA");
        text += source.slice(at + 9, end);
        at = end + 3;
        continue;
      }
      if (source.startsWith("<!--", at)) {
        const end = source.indexOf("-->", at);
        if (end < 0) fail("unterminated comment");
        at = end + 3;
        continue;
      }
      if (source[at] === "<") {
        flush();
        children.push(element());
        continue;
      }
      const next = source.indexOf("<", at);
      const end = next < 0 ? length : next;
      text += decode(source.slice(at, end));
      at = end;
    }
  };
  skipMisc();
  const root = element();
  skipMisc();
  if (at < length) fail("content after the root element");
  return root;
}

function escape(value: string, attribute: boolean) {
  let out = "";
  for (const character of value) {
    if (character === "&") out += "&amp;";
    else if (character === "<") out += "&lt;";
    else if (character === ">") out += "&gt;";
    else if (character === "\"" && attribute) out += "&quot;";
    else if (character === "\n" && attribute) out += "&#10;";
    else if (character === "\t" && attribute) out += "&#9;";
    else if (character !== "\r") out += character;
  }
  return out;
}

function usesSpectra(element: XmlElement): boolean {
  return element.name.startsWith("spectra:") ||
    Object.keys(element.attrs).some((key) => key.startsWith("spectra:")) ||
    element.children.some((child) => typeof child !== "string" && usesSpectra(child));
}

function write(element: XmlElement, root: boolean, out: string[]) {
  out.push("<", element.name);
  if (root) {
    out.push(` xmlns:one="${ONE_NS}"`);
    if (usesSpectra(element)) out.push(` xmlns:spectra="${SPECTRA_NS}"`);
  }
  for (const key of Object.keys(element.attrs).filter((key) => !key.startsWith("xmlns")).sort()) {
    out.push(" ", key, "=\"", escape(element.attrs[key]!, true), "\"");
  }
  if (!element.children.length) {
    out.push("/>");
    return;
  }
  out.push(">");
  for (const child of element.children) {
    if (typeof child === "string") out.push(escape(child, false));
    else write(child, false, out);
  }
  out.push("</", element.name, ">");
}

/** One element as it appears inside a page, without a declaration. */
export function serializeElement(element: XmlElement) {
  const out: string[] = [];
  write(element, false, out);
  return out.join("");
}

export function serializeXml(root: XmlElement) {
  const out: string[] = ["<?xml version=\"1.0\"?>\n"];
  write(root, true, out);
  return out.join("");
}

export function el(name: string, attrs: Record<string, string | number | undefined> = {}, children: XmlNode[] = []): XmlElement {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(attrs)) if (value !== undefined) clean[key] = String(value);
  return { name, attrs: clean, children };
}

export function elements(element: XmlElement, name?: string): XmlElement[] {
  return element.children.filter((child): child is XmlElement => typeof child !== "string" && (!name || child.name === name));
}

export function child(element: XmlElement, name: string): XmlElement | undefined {
  return element.children.find((node): node is XmlElement => typeof node !== "string" && node.name === name);
}

export function textOf(element: XmlElement): string {
  return element.children.map((node) => (typeof node === "string" ? node : textOf(node))).join("");
}

export function walk(element: XmlElement, visit: (element: XmlElement, parent?: XmlElement) => void, parent?: XmlElement) {
  visit(element, parent);
  for (const node of element.children) if (typeof node !== "string") walk(node, visit, element);
}
