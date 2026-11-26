import { managebacHref } from "../../../../shared/planner-provider-refresh";
import { richContentFromHtml, type SpectraRichContentAst } from "../rich-content";

const MEDIA = "img, iframe, video, audio, embed, object";
const CELL_BLOCKS = ["p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6"];
const IN_CELLS = ["td", "th"].flatMap((cell) => CELL_BLOCKS.map((tag) => `${cell} ${tag}`)).join(", ");

/**
 * A teacher's words from ManageBac as rich content. Its own links are relative
 * and its pictures and files need the student's sign-in there, so they become
 * links that open in ManageBac; one whose place is unknown keeps only its words.
 */
export function schoolRichContent(html: string, portalOrigin: string | null): SpectraRichContentAst {
  if (typeof DOMParser === "undefined") return richContentFromHtml(html);
  const page = new DOMParser().parseFromString(html, "text/html");
  for (const element of page.querySelectorAll("script, style, template, form, input, button")) element.remove();
  for (const media of page.querySelectorAll(MEDIA)) {
    const source = media.getAttribute("src") ?? media.querySelector("source")?.getAttribute("src") ?? media.getAttribute("data") ?? "";
    const href = managebacHref(source, portalOrigin);
    const words = media.getAttribute("alt")?.trim() || media.getAttribute("title")?.trim() || (media.tagName === "IMG" ? "Picture" : "Video");
    // A picture that is itself a link keeps where it led.
    if (media.closest("a[href]")) media.replaceWith(page.createTextNode(words));
    else if (!href) media.remove();
    else {
      const link = page.createElement("a");
      link.setAttribute("href", href);
      link.textContent = words;
      media.replaceWith(page.createTextNode(" "), link, page.createTextNode(" "));
    }
  }
  for (const link of page.querySelectorAll("a[href]")) {
    // An attached file's link holds its name and its size side by side.
    if (link.classList.contains("fr-file"))
      link.textContent = (link.textContent ?? "").replace(/\s+/g, " ").trim().replace(/(\.\w{2,5}) ?(\d[\d.,]* ?[KMG]?B)$/, "$1, $2");
    const href = managebacHref(link.getAttribute("href") ?? "", portalOrigin);
    if (href) link.setAttribute("href", href);
    else link.replaceWith(...link.childNodes);
  }
  // A table's cells hold one run of text: their paragraphs become lines of it.
  for (const block of page.querySelectorAll(IN_CELLS)) block.replaceWith(...block.childNodes, page.createElement("br"));
  // The editor's empty lines, left where a picture or a gap was.
  for (const line of page.querySelectorAll("p, div, li"))
    if (!line.textContent?.replace(/\u00a0/g, " ").trim()) line.remove();
  return richContentFromHtml(page.body.innerHTML);
}
