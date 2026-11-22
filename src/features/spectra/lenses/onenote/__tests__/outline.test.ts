import { describe, expect, it } from "vitest";
import { richContentFromProseMirror, richContentFromStored, richContentToMarkdown, richContentToProseMirror } from "../../../rich-content";
import { droppedParagraphs } from "../changeset";
import { linesMarkdown, outlineLines, pageStyles, restyledText, sameWordsBeforeRunStyles, writeOutline } from "../outline";
import { child, elements, ONE_NS, parseXml, type XmlElement } from "../xml";

describe("a changed OneNote paragraph", () => {
  const highlighted = "<span style='font-family:Segoe UI;background:yellow'>Exam on Friday</span>";

  it("keeps OneNote's font and highlight on the words that did not change", () => {
    expect(restyledText(highlighted, "Exam on Friday at 9")).toBe(
      "<span style='font-family:Segoe UI;background:yellow'>Exam on Friday at 9</span>",
    );
  });

  it("takes bold and links from the Markdown, everything else from OneNote", () => {
    const html = restyledText(`plain ${highlighted}`, "plain **Exam** on [Friday](https://example.com)");
    expect(html).toBe(
      "plain " +
        "<span style='font-family:Segoe UI;background:yellow;font-weight:bold'>Exam</span>" +
        "<span style='font-family:Segoe UI;background:yellow'> on </span>" +
        "<a href=\"https://example.com\"><span style='font-family:Segoe UI;background:yellow'>Friday</span></a>",
    );
  });

  it("drops bold that was removed in Spectra and keeps the colour", () => {
    expect(restyledText("<span style='font-weight:bold;color:#c00000'>Due</span> soon", "Due later")).toBe(
      "<span style='color:#c00000'>Due</span> later",
    );
  });

  it("writes plain Markdown when OneNote had no text there", () => {
    expect(restyledText("", "**new**")).toBe("<span style='font-weight:bold'>new</span>");
  });
});

describe("writing an outline back", () => {
  const styles = pageStyles(parseXml(`<one:Page xmlns:one="${ONE_NS}"/>`));
  it("keeps inline and display LaTeX through the outline's editable text", () => {
    const document = String.raw`Compare $x_1$ and $\frac{1}{2}$.

\[
  y = \frac{x_2}{3}
\]`;
    const outline = writeOutline(undefined, document, styles, { x: 0, y: 0, width: 360 });
    const ast = richContentFromStored(linesMarkdown(outlineLines(outline, styles)));
    expect(ast.blocks).toMatchObject([
      { type: "paragraph", content: expect.arrayContaining([{ type: "inline_math", math: "x_1", complete: true }]) },
      { type: "math_block", math: String.raw`y = \frac{x_2}{3}` },
    ]);
  });
  const existing = parseXml(
    `<one:Outline xmlns:one="${ONE_NS}" objectID="{O1}"><one:Position x="36" y="80" z="10"/><one:Size width="200" height="14"/>` +
      `<one:OEChildren><one:OE><one:T><![CDATA[Before]]></one:T></one:OE></one:OEChildren></one:Outline>`,
  );

  it("leaves out z for an outline OneNote holds, so it keeps its place above a printout", () => {
    const written = writeOutline(existing, "After", styles, { x: 36, y: 80, width: 200 });
    expect(child(written, "one:Position")?.attrs.z).toBeUndefined();
  });

  it("gives a new outline the z it was placed at", () => {
    const written = writeOutline(undefined, "New", styles, { x: 36, y: 80, width: 200, z: 12 });
    expect(child(written, "one:Position")?.attrs.z).toBe("12");
  });
});

describe("editing an outline's words on the board", () => {
  const styles = pageStyles(parseXml(`<one:Page xmlns:one="${ONE_NS}"/>`));
  const sha = "a".repeat(64);
  const outline = parseXml(
    `<one:Outline xmlns:one="${ONE_NS}" objectID="{O1}"><one:Position x="36" y="80" z="1"/><one:Size width="300" height="60"/><one:OEChildren>` +
      `<one:OE objectID="{E1}"><one:T><![CDATA[A poem]]></one:T></one:OE>` +
      `<one:OE objectID="{E2}"><one:Image format="png"><one:Size width="80" height="60"/><one:Data><spectra:Blob xmlns:spectra="urn:spectra:onenote-package:1" sha256="${sha}" size="10"/></one:Data></one:Image></one:OE>` +
      `<one:OE objectID="{E3}"><one:Table objectID="{T1}" bordersVisible="false"><one:Columns><one:Column index="0" width="77"/><one:Column index="1" width="155"/></one:Columns><one:Row><one:Cell><one:OEChildren><one:OE objectID="{C1}"><one:T><![CDATA[x]]></one:T></one:OE></one:OEChildren></one:Cell>` +
      `<one:Cell><one:OEChildren><one:OE objectID="{C2}"><one:T><![CDATA[y]]></one:T></one:OE></one:OEChildren></one:Cell></one:Row>` +
      `<one:Row><one:Cell><one:OEChildren><one:OE objectID="{C3}"><one:T><![CDATA[1]]></one:T></one:OE></one:OEChildren></one:Cell>` +
      `<one:Cell shadingColor="#ffff00"><one:OEChildren><one:OE objectID="{C4}"><one:T><![CDATA[2]]></one:T><one:Image objectID="{I1}"/></one:OE></one:OEChildren></one:Cell></one:Row></one:Table></one:OE>` +
      `</one:OEChildren></one:Outline>`,
  );

  it("keeps the outline's picture and table through the text editor", () => {
    const shown = linesMarkdown(outlineLines(outline, styles));
    // What the board's editor stores after its words change.
    const edited = richContentToMarkdown(richContentFromProseMirror(richContentToProseMirror(richContentFromStored(shown)))).replace("A poem", "A poem, read aloud");
    const written = writeOutline(outline, edited, styles, { x: 36, y: 80, width: 300, height: 60 });
    expect(droppedParagraphs(outline, written)).toEqual([]);
    const ids: string[] = [];
    const walk = (element: typeof written) => {
      if (element.attrs.objectID) ids.push(element.attrs.objectID);
      for (const node of element.children) if (typeof node !== "string") walk(node);
    };
    walk(written);
    expect(ids).toEqual(expect.arrayContaining(["{E1}", "{E2}", "{E3}"]));
    expect(child(child(written, "one:OEChildren")!, "one:OE")).toBeTruthy();
  });

  const tableIn = (element: XmlElement) => outlineLines(element, styles).find((line) => line.kind === "table")!.oe!.children
    .find((node): node is XmlElement => typeof node !== "string" && node.name === "one:Table")!;
  const cellsIn = (table: XmlElement) => elements(table, "one:Row").map((row) => elements(row, "one:Cell"));
  const markdown = linesMarkdown(outlineLines(outline, styles));
  const placement = { x: 36, y: 80, width: 300, height: 60 };

  it("updates a table cell without dropping its picture or any native cell paragraph", () => {
    const written = writeOutline(outline, markdown.replace("| 1 | 2 |", "| 1 | **3** |"), styles, placement);
    const original = tableIn(outline);
    const table = tableIn(written);
    const cells = cellsIn(table);
    expect(table.attrs).toEqual(original.attrs);
    expect(cells[0]).toEqual(cellsIn(original)[0]);
    expect(cells[1]![0]).toBe(cellsIn(original)[1]![0]);
    expect(cells[1]![1]!.attrs.shadingColor).toBe("#ffff00");
    const paragraph = child(child(cells[1]![1]!, "one:OEChildren")!, "one:OE")!;
    expect(paragraph.attrs.objectID).toBe("{C4}");
    expect(child(paragraph, "one:Image")?.attrs.objectID).toBe("{I1}");
    expect(linesMarkdown(outlineLines(written, styles))).toContain("| 1 | **3** |");
    expect(droppedParagraphs(outline, written)).toEqual([]);
  });

  it("edits one line in a cell without rewriting its other lines or nested table", () => {
    const original = parseXml(`<one:Outline xmlns:one="${ONE_NS}" objectID="{O}"><one:OEChildren><one:OE objectID="{T}">` +
      `<one:Table><one:Row><one:Cell><one:OEChildren>` +
      `<one:OE objectID="{A}"><one:T>Change this line</one:T></one:OE>` +
      `<one:OE objectID="{B}"><one:T><![CDATA[<span style='font-weight:bold'>Keep this line</span>]]></one:T></one:OE>` +
      `<one:OE objectID="{N}"><one:Table><one:Row><one:Cell><one:OEChildren><one:OE objectID="{C}"><one:T>Nested</one:T></one:OE></one:OEChildren></one:Cell></one:Row></one:Table></one:OE>` +
      `</one:OEChildren></one:Cell></one:Row></one:Table></one:OE></one:OEChildren></one:Outline>`);
    const shown = linesMarkdown(outlineLines(original, styles));
    expect(shown).toContain("Change this line<br>**Keep this line**");
    const stored = richContentToMarkdown(richContentFromProseMirror(richContentToProseMirror(richContentFromStored(shown))));
    expect(stored).toContain("Change this line<br>**Keep this line**");
    const written = writeOutline(original, stored.replace("Change this line", "Edited line"), styles, placement);
    const paragraphs = (element: XmlElement) => elements(child(cellsIn(tableIn(element))[0]![0]!, "one:OEChildren")!, "one:OE");
    expect(paragraphs(written).map((paragraph) => paragraph.attrs.objectID)).toEqual(["{A}", "{B}", "{N}"]);
    expect(paragraphs(written).slice(1)).toEqual(paragraphs(original).slice(1));
    expect(droppedParagraphs(original, written)).toEqual([]);
    expect(linesMarkdown(outlineLines(written, styles))).toContain("Edited line<br>**Keep this line**");
    const legacy = writeOutline(original, stored.replace("Change this line<br>", "Edited line "), styles, placement);
    expect(paragraphs(legacy).slice(1)).toEqual(paragraphs(original).slice(1));
    expect(droppedParagraphs(original, legacy)).toEqual([]);
  });

  it("retains native cells and column widths when inserting a row or column", () => {
    const original = cellsIn(tableIn(outline));
    const rowInsert = writeOutline(outline, markdown.replace("| 1 | 2 |", "| 8 | 9 |\n| 1 | 2 |"), styles, placement);
    expect(cellsIn(tableIn(rowInsert))[2]).toEqual(original[1]);
    expect(droppedParagraphs(outline, rowInsert)).toEqual([]);
    const columnInsert = writeOutline(outline, markdown.replace("| x | y |", "| x | middle | y |").replace("| --- | --- |", "| --- | --- | --- |").replace("| 1 | 2 |", "| 1 | 9 | 2 |"), styles, placement);
    const table = tableIn(columnInsert);
    expect(cellsIn(table)[1]![2]).toBe(original[1]![1]);
    expect(elements(child(table, "one:Columns")!, "one:Column").map((column) => column.attrs.width)).toEqual(["77", "120", "155"]);
    expect(droppedParagraphs(outline, columnInsert)).toEqual([]);
  });
});

describe("OneNote's empty paragraphs", () => {
  const styles = pageStyles(parseXml(`<one:Page xmlns:one="${ONE_NS}"/>`));
  const spaced = parseXml(
    `<one:Outline xmlns:one="${ONE_NS}" objectID="{O1}"><one:OEChildren>` +
      `<one:OE objectID="{A}"><one:T><![CDATA[First]]></one:T></one:OE>` +
      `<one:OE objectID="{S1}"><one:T><![CDATA[]]></one:T></one:OE>` +
      `<one:OE objectID="{S2}"><one:T><![CDATA[]]></one:T></one:OE>` +
      `<one:OE objectID="{B}"><one:T><![CDATA[Second]]></one:T></one:OE>` +
      `</one:OEChildren></one:Outline>`,
  );
  const order = (outline: ReturnType<typeof parseXml>) => {
    const ids: string[] = [];
    const walk = (element: ReturnType<typeof parseXml>) => {
      if (element.name === "one:OE" && element.attrs.objectID) ids.push(element.attrs.objectID);
      for (const node of element.children) if (typeof node !== "string") walk(node);
    };
    walk(outline);
    return ids;
  };

  it("stay where they were when the words around them change", () => {
    const written = writeOutline(spaced, "First, edited\nSecond", styles, { x: 0, y: 0, width: 200 });
    expect(order(written)).toEqual(["{A}", "{S1}", "{S2}", "{B}"]);
    expect(droppedParagraphs(spaced, written)).toEqual([]);
  });

  it("follow the line they came after, and go with it", () => {
    expect(order(writeOutline(spaced, "Zero\nFirst\nSecond", styles, { x: 0, y: 0, width: 200 }))).toEqual([undefined, "{A}", "{S1}", "{S2}", "{B}"].filter(Boolean));
    const withoutFirst = writeOutline(spaced, "Second", styles, { x: 0, y: 0, width: 200 });
    expect(droppedParagraphs(spaced, withoutFirst)).toEqual(["{A}"]);
  });
});

describe("underline, colour and highlight between OneNote and Spectra", () => {
  it("reads them into Markdown and writes them back as OneNote's spans", async () => {
    const { htmlToMarkdown, markdownToHtml } = await import("../outline");
    const html = "<span style='text-decoration:underline'>under</span> <span style='color:#c00000'>red</span> <span style='background:yellow;mso-highlight:yellow'>lit</span> <span style='color:black'>ink</span>";
    const markdown = htmlToMarkdown(html);
    expect(markdown).toBe('<u>under</u> <span style="color:#c00000">red</span> <span style="background-color:yellow">lit</span> ink');
    expect(markdownToHtml(markdown)).toBe(
      "<span style='text-decoration:underline'>under</span> <span style='color:#c00000'>red</span> <span style='background:yellow'>lit</span> ink",
    );
    expect(htmlToMarkdown("a &lt;u&gt; b")).toBe(String.raw`a \<u> b`);
  });

  it("lets Spectra change or take away a colour it can see", () => {
    const old = "<span style='color:#c00000'>Due</span> <span style='text-decoration:underline'>soon</span>";
    expect(restyledText(old, '<span style="color:#2e75b5">Due</span> soon')).toBe("<span style='color:#2e75b5'>Due</span> soon");
    expect(restyledText(old, 'Due <span style="color:green">soon</span> <u>now</u>')).toBe("Due <span style='color:green'>soon</span> <span style='text-decoration:underline'>now</span>");
  });

  it("keeps OneNote's underline when the Markdown is from before Spectra wrote underlines", () => {
    expect(restyledText("<span style='text-decoration:underline'>Due</span> soon", "Due later")).toBe(
      "<span style='text-decoration:underline'>Due</span> later",
    );
  });

  it("round-trips a coloured, highlighted run through Spectra's Markdown and editor", () => {
    const markdown = '**<span style="color:#c00000;background-color:yellow">Key</span>** term';
    const ast = richContentFromStored(markdown);
    const back = richContentToMarkdown(richContentFromProseMirror(richContentToProseMirror(ast)));
    expect(back).toBe(markdown);
  });
});

describe("a board opened before run styles were read", () => {
  it("is not rewritten for words that only gained their colours", () => {
    expect(sameWordsBeforeRunStyles("Due **soon**", 'Due **<span style="color:red">soon</span>**')).toBe(true);
    expect(sameWordsBeforeRunStyles("Due later", 'Due <span style="color:red">soon</span>')).toBe(false);
    expect(sameWordsBeforeRunStyles('<u>Due</u>', "Due")).toBe(false);
  });
});
