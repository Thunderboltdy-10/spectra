import { describe, expect, it } from "vitest";
import { documentSections } from "../../../../shared/embed-sections";

const heading = (text: string, level: number, id: string) => ({ type: "heading", level, text, id });
const paragraph = (text: string) => ({ type: "paragraph", text });

describe("document sections", () => {
  it("lets a title with nothing under it open the first part", () => {
    const sections = documentSections([
      heading("Causes of World War One", 1, "title"),
      heading("Long-term causes", 2, "long"),
      paragraph("Militarism, alliances, imperialism and nationalism."),
      heading("The trigger", 2, "trigger"),
      paragraph("The assassination in Sarajevo."),
    ]);
    expect(sections.map((section) => [section.id, section.from, section.to])).toEqual([
      ["title", 0, 3],
      ["trigger", 3, 5],
    ]);
  });

  it("keeps each part that has writing under its heading", () => {
    const sections = documentSections([
      heading("One", 2, "a"),
      paragraph("First."),
      heading("Two", 2, "b"),
      paragraph("Second."),
    ]);
    expect(sections.map((section) => section.id)).toEqual(["a", "b"]);
  });
});
describe("choosing the parts an embed shows", () => {
  it("takes a work kept on a computer at its word, and checks any other", async () => {
    const { resolveShown } = await import("../../../../shared/embed-sections");
    const content = { slides: [{ id: "slide-1", title: "Opening slide" }, { id: "slide-2", title: "Next" }] };
    expect(resolveShown("presentation", content, { sections: ["Life and fire"] }, "device")).toEqual({ show: "section", sections: ["Life and fire"] });
    expect(() => resolveShown("presentation", content, { sections: ["Life and fire"] })).toThrow('No slide "Life and fire"');
    expect(resolveShown("presentation", content, { sections: ["2"] })).toEqual({ show: "section", sections: ["slide-2"] });
  });
});

describe("links between code pages", () => {
  it("follow a name with a space written as %20", async () => {
    const { codePageLinked } = await import("../../../../shared/embed-sections");
    const content = {
      runtime: "browser",
      entryFileId: "a",
      files: [
        { id: "a", path: "index.html", source: "<title>Home</title>" },
        { id: "b", path: "pages/My page.html", source: "<title>Mine</title>" },
      ],
    };
    expect(codePageLinked(content, "a", "pages/My%20page.html")).toBe("b");
    expect(codePageLinked(content, "a", "pages/My page.html#top")).toBe("b");
    expect(codePageLinked(content, "a", "pages/100%.html")).toBeUndefined();
  });
});
