/*
 * What is copied out of Spectra, as it should arrive elsewhere: nothing but
 * what was selected. A selection dragged (or triple-clicked) to the end of a
 * paragraph reaches into the next block, and a document ends in an empty
 * line, so both would paste with blank lines under them. Editors write their
 * own clipboard and only lose the blank ends; what is copied from a page is
 * written here, as plain words and simple HTML without the app's look.
 */

const BLOCK = "p,div,li,ul,ol,h1,h2,h3,h4,h5,h6,blockquote,pre,section,article,span";
const HOLDS = "img,picture,video,audio,iframe,hr,table,input,svg,math,canvas,[data-type],[data-node-type]";
const NOT_CONTENT = "button,script,style,[aria-hidden='true'],[hidden],.sr-only,.select-none,[data-no-copy]";
const KEPT = new Set(["href", "src", "alt", "title", "colspan", "rowspan", "start", "type", "checked", "lang", "dir"]);

/** Text without the empty lines around it; spaces that indent the first line stay. */
export const trimBlankLines = (text: string) => text.replace(/^(?:[ \t ]*\r?\n)+/, "").replace(/(?:\r?\n[ \t ]*)+$/, "");

function isBlank(node: Node): boolean {
  if (node.nodeType === Node.TEXT_NODE) return !node.textContent?.replace(/[\s​﻿]/g, "");
  if (node.nodeType !== Node.ELEMENT_NODE || node.nodeName === "BR") return true;
  const element = node as Element;
  return element.matches(BLOCK) && !element.matches(HOLDS) && !element.querySelector(HOLDS) && [...node.childNodes].every(isBlank);
}

/** Takes the blank blocks off the end and says how many went. */
function dropBlankEnd(parent: Node): number {
  let dropped = 0;
  while (parent.lastChild && isBlank(parent.lastChild)) {
    if (parent.lastChild.nodeType === Node.ELEMENT_NODE) dropped += 1;
    parent.removeChild(parent.lastChild);
  }
  // A list or a quote can end in an empty line of its own.
  if (parent.lastChild && /^(?:UL|OL|LI|BLOCKQUOTE)$/.test(parent.lastChild.nodeName)) dropped += dropBlankEnd(parent.lastChild);
  return dropped;
}

/** The one paragraph that is all there is. Pasted as a paragraph, its words would bring a new line after them. */
function onlyParagraph(parent: Element) {
  const [first, ...rest] = [...parent.childNodes].filter((node) => !isBlank(node));
  return first && !rest.length && first.nodeName === "P" ? (first as Element) : null;
}

/** An editor's HTML without the empty lines under it. */
export function trimEditorHtml(html: string) {
  const body = new DOMParser().parseFromString(html, "text/html").body;
  const first = body.querySelector("[data-pm-slice]");
  const dropped = dropBlankEnd(body);
  if (!body.childNodes.length) return html;
  const only = onlyParagraph(body);
  if (only) {
    const words = document.createElement("span");
    words.setAttribute("data-pm-slice", "0 0 []");
    words.append(...only.childNodes);
    return words.outerHTML;
  }
  if (!dropped) return html;
  const slice = first?.getAttribute("data-pm-slice");
  // What is left ends in a whole block, not in the open one that was dropped.
  if (first?.isConnected && slice) first.setAttribute("data-pm-slice", slice.replace(/^(\d+) \d+/, "$1 0"));
  return body.innerHTML;
}

function dropAttributes(element: Element) {
  const maths = Boolean(element.closest("math"));
  for (const { name } of [...element.attributes]) {
    const stays = maths ? name !== "class" && name !== "style" : KEPT.has(name);
    if (!stays) element.removeAttribute(name);
  }
}

/** The selection as simple HTML: what it says and links to, not how the app draws it. */
export function cleanFragment(fragment: DocumentFragment, base: string) {
  const holder = document.createElement("div");
  holder.append(fragment);
  for (const math of holder.querySelectorAll(".katex")) {
    const note = math.querySelector("annotation");
    const tex = note?.textContent ?? "";
    note?.parentNode?.removeChild(note);
    const drawn = math.querySelector("math");
    if (drawn) drawn.setAttribute("data-tex", tex);
    if (drawn || tex) math.replaceWith(drawn ?? tex);
  }
  for (const element of holder.querySelectorAll(NOT_CONTENT)) element.parentNode?.removeChild(element);
  for (const element of holder.querySelectorAll("*")) {
    dropAttributes(element);
    for (const name of ["href", "src"]) {
      const value = element.getAttribute(name);
      if (!value) continue;
      try {
        element.setAttribute(name, new URL(value, base).href);
      } catch {
        element.removeAttribute(name);
      }
    }
    if (element.nodeName === "TABLE") {
      element.setAttribute("border", "1");
      element.setAttribute("style", "border-collapse:collapse");
    }
  }
  dropBlankEnd(holder);
  return holder;
}

/** Drawn maths reads as scattered letters; its source is what a plain field can hold. */
function textWithMaths(holder: HTMLElement) {
  const read = holder.cloneNode(true) as HTMLElement;
  for (const math of read.querySelectorAll("math")) {
    const tex = math.getAttribute("data-tex") || math.textContent || "";
    math.replaceWith(math.getAttribute("display") === "block" ? `\n$$${tex}$$\n` : `$${tex}$`);
  }
  read.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;white-space:normal";
  document.body.append(read);
  const text = trimBlankLines(read.innerText);
  document.body.removeChild(read);
  return text;
}

/** Writes the copy of a page's selection, and tidies what an editor wrote. */
export function cleanCopy(event: ClipboardEvent) {
  const data = event.clipboardData;
  const target = event.target instanceof Element ? event.target : null;
  if (!data || target?.closest("input, textarea, [role='grid']")) return;
  if (event.defaultPrevented) {
    const text = data.getData("text/plain");
    const html = data.getData("text/html");
    const tidy = trimBlankLines(text);
    if (tidy && tidy !== text) data.setData("text/plain", tidy);
    const tidyHtml = html && trimEditorHtml(html);
    if (tidyHtml && tidyHtml !== html) data.setData("text/html", tidyHtml);
    return;
  }
  const selection = window.getSelection();
  if (event.type === "cut" || !selection?.rangeCount || selection.isCollapsed || target?.closest("[contenteditable='true']")) return;
  const fragment = document.createDocumentFragment();
  for (let index = 0; index < selection.rangeCount; index += 1) fragment.append(selection.getRangeAt(index).cloneContents());
  const holder = cleanFragment(fragment, document.baseURI);
  const maths = holder.querySelectorAll("math");
  const text = maths.length ? textWithMaths(holder) : trimBlankLines(selection.toString());
  if (!text.trim() && !holder.querySelector("img")) return;
  for (const math of maths) math.removeAttribute("data-tex");
  data.setData("text/plain", text);
  data.setData("text/html", (onlyParagraph(holder) ?? holder).innerHTML.trim());
  event.preventDefault();
}
