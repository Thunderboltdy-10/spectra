// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Editor, Node } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { cleanOfficeHtml, pastedFiles, pastedText } from "../clipboard";

const word = (body: string) =>
  `<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><!--StartFragment-->${body}<!--EndFragment--></body></html>`;
const bullet = (text: string, level = 1) =>
  `<p class=MsoListParagraph style="text-indent:-18.0pt;mso-list:l0 level${level} lfo1"><![if !supportLists]><span style="font-family:Symbol">·<span style="font:7.0pt">&nbsp;&nbsp;</span></span><![endif]>${text}<o:p></o:p></p>`;
const numbered = (marker: string, text: string) =>
  `<p class=MsoListParagraph style="mso-list:l1 level1 lfo2"><![if !supportLists]><span>${marker}<span>&nbsp;</span></span><![endif]>${text}<o:p></o:p></p>`;

describe("pasting from Word", () => {
  it("makes Word's list paragraphs real nested lists", () => {
    const html = cleanOfficeHtml(word(`<p class=MsoNormal>Intro<o:p></o:p></p>${bullet("One")}${bullet("Inner", 2)}${bullet("Two")}<p class=MsoNormal>After</p>`));
    expect(html).toBe("<p>Intro</p><ul><li><p>One</p><ul><li><p>Inner</p></li></ul></li><li><p>Two</p></li></ul><p>After</p>");
  });

  it("tells numbered lists from bullets", () => {
    const html = cleanOfficeHtml(word(`${numbered("1.", "First")}${numbered("2.", "Second")}`));
    expect(html).toBe("<ol><li><p>First</p></li><li><p>Second</p></li></ol>");
  });

  it("keeps bold, italics and colour but drops Word's own styling", () => {
    const html = cleanOfficeHtml(word(`<p class=MsoNormal style="margin:0;mso-pagination:none"><b>Bold</b> <span style="color:red;mso-bidi-font-weight:bold">red</span><o:p></o:p></p>`));
    expect(html).toBe('<p><b>Bold</b> <span style="color:red">red</span></p>');
  });

  it("leaves other HTML alone", () => {
    expect(cleanOfficeHtml("<p><b>Web</b> text</p>")).toBe("<p><b>Web</b> text</p>");
  });
});

describe("a web page that writes the editor's own note", () => {
  const note = (context: unknown) => `1 1 ${JSON.stringify(context)}`.replace(/"/g, "&quot;");
  const Card = Node.create({
    name: "card",
    group: "block",
    content: "block+",
    addAttributes: () => ({ src: { default: null }, tone: { default: null } }),
    parseHTML: () => [{ tag: "never" }],
    renderHTML: ({ node }) => ["a", { href: node.attrs.src, "data-tone": node.attrs.tone }, 0],
  });
  const paste = (html: string, clean: boolean) => {
    let made = "";
    const editor = new Editor({
      extensions: [StarterKit, Card],
      content: "<p></p>",
      editorProps: { ...(clean ? { transformPastedHTML: cleanOfficeHtml } : {}), transformPasted: (slice) => ((made = JSON.stringify(slice)), slice) },
    });
    editor.view.pasteHTML(html, new Event("paste") as ClipboardEvent);
    editor.destroy();
    return made;
  };

  it("can't put an address, markup or an element in through it", () => {
    const html = `<p data-pm-slice="${note(["card", { src: "javascript:alert(1)", tone: "warm" }])}">Words</p>`;
    expect(paste(html, false)).toContain("javascript:");
    const made = paste(html, true);
    expect(made).toContain("Words");
    expect(made).toContain('"tone":"warm"');
    expect(made).not.toContain("javascript:");
  });

  it("keeps plain values only, whatever the note looks like", () => {
    const read = (context: string) => /data-pm-slice="([^"]*)"/.exec(cleanOfficeHtml(`<p DATA-PM-SLICE='${context}'>x</p>`))?.[1]?.replace(/&quot;/g, '"');
    expect(read('1 1 ["table",{"colwidth":[120,null],"id":"a-1","wide":true}]')).toBe('1 1 ["table",{"colwidth":[120,null],"id":"a-1","wide":true}]');
    expect(read('2 2 -1 ["listItem",null]')).toBe('2 2 -1 ["listItem",null]');
    expect(read('1 1 ["card",{"tone":["img",{"onerror":"x"}],"html":"<b>","__proto__":{"onclick":"x"}}]')).toBe('1 1 ["card",{}]');
    expect(read("1 1 {}")).toBe("1 1 []");
    expect(read("nonsense")).toBe("0 0 []");
  });

  it("keeps loose table rows, and leaves other HTML exactly as it was", () => {
    expect(cleanOfficeHtml('<tr data-pm-slice="1 1 []"><td>a</td></tr>')).toBe('<tr data-pm-slice="1 1 []"><td>a</td></tr>');
    expect(cleanOfficeHtml("<p>Any <b>page")).toBe("<p>Any <b>page");
  });

  it("is what every editor uses", () => {
    for (const name of ["artifact-rich-text-editor", "slide-text-field", "document-studio"])
      expect(readFileSync(`src/features/spectra/components/${name}.tsx`, "utf8")).toMatch(/transformPastedHTML: cleanOfficeHtml/);
  });
});

describe("what a paste carries", () => {
  const data = (text: string, file?: File) => {
    const files = file ? [file] : [];
    return {
      getData: (type: string) => (type === "text/plain" ? text : ""),
      files: Object.assign(files, { item: (index: number) => files[index] ?? null }),
    } as unknown as DataTransfer;
  };
  const picture = new File(["png"], "image.png", { type: "image/png" });

  it("is text when Word adds a picture of the selection", () => {
    expect(pastedFiles(data("Some text", picture))).toEqual([]);
    expect(pastedText(data("Some text", picture))).toBe("Some text");
  });

  it("is the file when there is nothing else", () => {
    expect(pastedFiles(data("", picture))).toEqual([picture]);
    expect(pastedFiles(data("  \n", picture))).toEqual([picture]);
  });
});
