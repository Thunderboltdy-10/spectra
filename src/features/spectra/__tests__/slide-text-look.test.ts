/* eslint-disable spectra/no-raw-hex-in-styles -- Native PowerPoint fixture colors, not UI styles. */
import { describe, expect, it } from "vitest";
import { boxAlignment, boxList, boxSays, listBox, restyleBox } from "../presentation/text-look";
import type { PresentationObject, PresentationParagraph } from "../presentation/model";

const box = (paragraphs: PresentationParagraph[], style?: Record<string, unknown>): PresentationObject => ({
  id: "box", type: "text", x: 0, y: 0, width: 100, height: 50, rotation: 0, ...(style ? { style } : {}),
  content: { text: paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join("")).join("\n"), paragraphs },
});
const paragraphsOf = (object: PresentationObject) => (object.content as { paragraphs: PresentationParagraph[] }).paragraphs;

describe("a look given to a whole text box", () => {
  it("takes over what single words said, and nothing else about them", () => {
    const object = box([{ alignment: "right", runs: [{ text: "The " }, { text: "slope", bold: false, color: "#ff0000" }] }], { fontSize: 24 });
    restyleBox(object, { fontWeight: 700 });
    expect(object.style).toEqual({ fontSize: 24, fontWeight: 700 });
    expect(paragraphsOf(object)).toEqual([{ alignment: "right", runs: [{ text: "The " }, { text: "slope", color: "#ff0000" }] }]);
    restyleBox(object, { align: "center", color: undefined });
    expect(object.style).toEqual({ fontSize: 24, fontWeight: 700, align: "center" });
    expect(paragraphsOf(object)).toEqual([{ runs: [{ text: "The " }, { text: "slope" }] }]);
  });

  it("says bold only when all of it is", () => {
    expect(boxSays(box([{ runs: [{ text: "a", bold: true }, { text: " " }, { text: "b", bold: true }] }]), "bold", false)).toBe(true);
    expect(boxSays(box([{ runs: [{ text: "a", bold: true }, { text: "b" }] }]), "bold", false)).toBeUndefined();
    expect(boxSays(box([{ runs: [{ text: "a" }] }]), "bold", true)).toBe(true);
    expect(boxSays(box([{ runs: [{ text: "" }] }]), "fontSizePt", 24)).toBe(24);
    expect(boxAlignment(box([{ runs: [], alignment: "center" }, { runs: [] }]), "left")).toBeUndefined();
  });

  it("makes real lists, and takes back bullets that were typed into the words", () => {
    const object = box([{ runs: [{ text: "• One", bold: true }] }, { runs: [{ text: "• Two" }] }], { listStyle: "bullet", fontSize: 20 });
    listBox(object, "numbered");
    expect(paragraphsOf(object)).toEqual([{ bullet: "numbered", runs: [{ text: "One", bold: true }] }, { bullet: "numbered", runs: [{ text: "Two" }] }]);
    expect(object.style).toEqual({ fontSize: 20 });
    expect(boxList(object, undefined)).toBe("numbered");
    listBox(object, "none");
    expect(boxList(object, "bullet")).toBeUndefined();
    // A bullet someone typed themselves is theirs.
    const theirs = box([{ runs: [{ text: "• One" }] }]);
    listBox(theirs, "bullet");
    expect(paragraphsOf(theirs)[0]!.runs[0]!.text).toBe("• One");
    expect(boxList(box([{ runs: [{ text: "One" }] }]), "bullet")).toBe("bullet");
  });
});
