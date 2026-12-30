// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  buildPresentationOdp,
  buildPresentationPptx,
  importPresentationFile,
  presentationFontFamily,
  presentationNativeFontFamily,
} from "../presentation/io";

describe("PowerPoint import ordering", () => {
  it("follows presentation.xml slide order when slide parts were reordered", async () => {
    const source = readFileSync("fixtures/office/pptx/typical-preservation.pptx");
    const files = unzipSync(source);
    const presentationXml = strFromU8(files["ppt/presentation.xml"]!);
    const slideIds = presentationXml.match(/<p:sldId\b[^>]*\/>/g) ?? [];
    expect(slideIds.length).toBeGreaterThanOrEqual(2);
    const reorderedXml = presentationXml.replace(
      /<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/,
      `<p:sldIdLst>${slideIds[1]}${slideIds[0]}${slideIds
        .slice(2)
        .join("")}</p:sldIdLst>`,
    );
    const reordered = zipSync({
      ...files,
      "ppt/presentation.xml": strToU8(reorderedXml),
    });

    const imported = await importPresentationFile(
      new File([reordered], "reordered.pptx", {
        type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      }),
    );

    expect(imported.content.slides.slice(0, 2).map((slide) => slide.title)).toEqual([
      "Text Only Slide",
      "Typical Presentation",
    ]);
  });

  it("resolves Spectra color tokens before writing a PowerPoint package", async () => {
    const imported = await buildPresentationPptx(
      {
        theme: {
          id: "token-test",
          tokens: {
            background: "var(--bg-primary)",
            body: "var(--text-primary)",
          },
        },
        slides: [
          {
            id: "slide-1",
            title: "Token test",
            objects: [
              {
                id: "text-1",
                type: "text",
                x: 100,
                y: 100,
                width: 800,
                height: 100,
                rotation: 0,
                content: { text: "Readable" },
                style: { color: "var(--text-primary)" },
              },
            ],
          },
        ],
      },
      [],
    );
    const files = unzipSync(new Uint8Array(await imported.arrayBuffer()));
    const slideXml = strFromU8(files["ppt/slides/slide1.xml"]!);

    expect(slideXml).toContain('val="211F1C"');
    expect(slideXml).not.toContain("var(--");
  });

  it("forwards object and theme fonts into the native package", async () => {
    expect(
      presentationFontFamily("  Georgia  ", { heading: "Manrope" }, 48),
    ).toBe("Georgia");
    expect(presentationFontFamily(undefined, { heading: "Cambria" }, 48)).toBe(
      "Cambria",
    );
    expect(presentationFontFamily(undefined, { body: "Aptos" }, 24)).toBe(
      "Aptos",
    );
    expect(
      presentationNativeFontFamily(
        "Georgia, Cambria, serif",
        { heading: "Manrope", body: "Aptos" },
        24,
      ),
    ).toBe("Georgia");

    const exported = await buildPresentationPptx(
      {
        theme: {
          id: "font-test",
          fonts: { heading: "Cambria", body: "Aptos" },
        },
        slides: [
          {
            id: "slide-1",
            title: "Font test",
            objects: [
              {
                id: "heading",
                type: "text",
                x: 100,
                y: 100,
                width: 800,
                height: 100,
                rotation: 0,
                content: { text: "Heading" },
                style: { fontSize: 48 },
              },
              {
                id: "body",
                type: "text",
                x: 100,
                y: 230,
                width: 800,
                height: 100,
                rotation: 0,
                content: { text: "Body" },
                style: {
                  fontSize: 24,
                  fontFamily: "Georgia, Cambria, serif",
                },
              },
            ],
          },
        ],
      },
      [],
    );
    const files = unzipSync(new Uint8Array(await exported.arrayBuffer()));
    const slideXml = strFromU8(files["ppt/slides/slide1.xml"]!);

    expect(slideXml).toContain('typeface="Cambria"');
    expect(slideXml).toContain('typeface="Georgia"');
  });

  it("writes each slide paragraph as its own native paragraph with its bullet, level and tick", async () => {
    const exported = await buildPresentationPptx(
      {
        theme: { id: "lists", fonts: { heading: "Aptos", body: "Aptos" } },
        slides: [
          {
            id: "slide-1",
            title: "Lists",
            objects: [
              {
                id: "body",
                type: "text",
                x: 100,
                y: 100,
                width: 800,
                height: 400,
                rotation: 0,
                content: {
                  text: "",
                  paragraphs: [
                    { runs: [{ text: "Intro " }, { text: "bold", bold: true }] },
                    { runs: [{ text: "Point" }], bullet: "bullet" },
                    { runs: [{ text: "Sub point" }], bullet: "bullet", level: 1 },
                    { runs: [{ text: "Step" }], bullet: "numbered", alignment: "center" },
                    { runs: [] },
                    { runs: [{ text: "Done" }], bullet: "bullet", checked: true },
                    { runs: [{ text: "x^2" }], block: "math" },
                    { runs: [{ text: "Call " }, { text: "fit()", code: true }] },
                  ],
                },
                style: { fontSize: 24 },
              },
            ],
          },
        ],
      },
      [],
    );
    const files = unzipSync(new Uint8Array(await exported.arrayBuffer()));
    const slideXml = strFromU8(files["ppt/slides/slide1.xml"]!);
    // An equation is PowerPoint's own, with its words beside it for a program that has none.
    const [own, fallback] = [slideXml.split("<mc:Fallback>")[0]!, slideXml.split("<mc:Fallback>")[1]!];
    expect(own).toContain("<m:sSup>");
    expect(slideXml).not.toContain("spectra-equation");
    const paragraphs = [...fallback.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map((match) => match[1]!);
    const words = paragraphs.map((paragraph) => [...paragraph.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((match) => match[1]).join(""));
    // A paragraph's runs stay together, and each paragraph is its own line.
    expect(words).toEqual(["Intro bold", "Point", "Sub point", "Step", "", "Done", "x^2", "Call fit()"]);
    expect(paragraphs[0]).toContain("<a:buNone/>");
    expect(paragraphs[1]).toMatch(/<a:buChar char="(?:&#x2022;|•)"\/>/);
    expect(paragraphs[2]).toContain('lvl="1"');
    expect(paragraphs[3]).toContain("<a:buAutoNum");
    expect(paragraphs[3]).toContain('algn="ctr"');
    expect(paragraphs[5]).toMatch(/<a:buChar char="(?:&#x2611;|☑)"\/>/);
    expect(paragraphs[6]).toContain('typeface="Cambria Math"');
    expect(paragraphs[7]).toContain('typeface="Consolas"');
  });
});

describe("a 4:3 deck with notes and a skipped slide", () => {
  const deck = {
    theme: { id: "plain" },
    settings: { aspectRatio: "4:3" as const, showSlideNumbers: true },
    slides: [
      { id: "one", title: "One", speakerNotes: "Say hello\nThen pause", objects: [{ id: "t", type: "text" as const, x: 100, y: 100, width: 800, height: 100, rotation: 0, content: { text: "One" } }] },
      { id: "two", title: "Two", hidden: true, objects: [{ id: "u", type: "text" as const, x: 100, y: 375, width: 400, height: 100, rotation: 0, content: { text: "Two" } }] },
    ],
  };

  it("exports to PowerPoint at 4:3 with the slide still skipped", async () => {
    const files = unzipSync(new Uint8Array(await (await buildPresentationPptx(deck as never, [])).arrayBuffer()));
    expect(strFromU8(files["ppt/presentation.xml"]!)).toMatch(/<p:sldSz cx="9144000" cy="6858000"/);
    expect(strFromU8(files["ppt/slides/slide2.xml"]!)).toMatch(/show="0"/);
  });

  it("goes to OpenDocument and back keeping its size, notes and skipped slide", async () => {
    const blob = buildPresentationOdp(deck as never);
    const back = await importPresentationFile(new File([await blob.arrayBuffer()], "deck.odp", { type: blob.type }));
    expect(back.content.settings?.aspectRatio).toBe("4:3");
    expect(back.content.slides[0]!.speakerNotes).toBe("Say hello\nThen pause");
    expect(back.content.slides[0]!.objects).toHaveLength(1);
    expect(back.content.slides[1]!.hidden).toBe(true);
    expect(back.content.slides[1]!.objects[0]!.y).toBeCloseTo(375, 0);
  });
});
