import { describe, expect, it } from "vitest";
import { richContentFromProseMirror, richContentFromStored, richContentToMarkdown, richContentToProseMirror } from "../../../rich-content";
import { droppedParagraphs } from "../changeset";
import { linesMarkdown, outlineLines, pageStyles, restyledText, sameWordsBeforeRunStyles, writeOutline } from "../outline";
import { child, ONE_NS, parseXml } from "../xml";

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
      `<one:OE objectID="{E3}"><one:Table><one:Row><one:Cell><one:OEChildren><one:OE objectID="{C1}"><one:T><![CDATA[x]]></one:T></one:OE></one:OEChildren></one:Cell>` +
      `<one:Cell><one:OEChildren><one:OE objectID="{C2}"><one:T><![CDATA[y]]></one:T></one:OE></one:OEChildren></one:Cell></one:Row>` +
      `<one:Row><one:Cell><one:OEChildren><one:OE objectID="{C3}"><one:T><![CDATA[1]]></one:T></one:OE></one:OEChildren></one:Cell>` +
      `<one:Cell><one:OEChildren><one:OE objectID="{C4}"><one:T><![CDATA[2]]></one:T></one:OE></one:OEChildren></one:Cell></one:Row></one:Table></one:OE>` +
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
