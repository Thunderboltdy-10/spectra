import { describe, expect, it } from "vitest";
import { classifyLibraryImport, projectLibraryImportContent } from "../organization/library-import";

const brought = (name: string, text: string) => {
  const file = new File([text], name);
  return projectLibraryImportContent(file, classifyLibraryImport(file).blueprintKey!);
};

describe("text files brought into the Library", () => {
  it("keeps a table's cells, numbers and quoted commas", async () => {
    const book = (await brought("Q1: costs.csv", 'Item,Cost\r\n"Beaker, 250 ml",4.50\r\n')) as { sheets: Array<{ name: string; cells: Record<string, { value?: unknown }> }> };
    expect(book.sheets[0]!.name).toBe("Q1  costs");
    expect(book.sheets[0]!.cells.A2!.value).toBe("Beaker, 250 ml");
    expect(book.sheets[0]!.cells.B2!.value).toBe(4.5);
  });

  it("keeps code as it was written", async () => {
    const source = 'print("a\\nb")';
    const code = (await brought("main.py", source)) as { files: Array<{ path: string; source: string }>; runtime: string };
    expect(code.files).toMatchObject([{ path: "main.py", source }]);
    expect(code.runtime).toBe("python");
  });

  it("reads Markdown's headings, and text it can't read as plain paragraphs", async () => {
    const read = (await brought("notes.md", "# Osmosis\n\nWater moves.")) as { outline: Array<{ title: string }> };
    expect(read.outline[0]!.title).toBe("Osmosis");
    const plain = (await brought("notes.md", "<!-- keep:abc visual -->\n\nWater moves.")) as { blocks: Array<{ text: string }> };
    expect(plain.blocks.at(-1)!.text).toBe("Water moves.");
  });

  it("keeps old Office files as files instead of making an empty artifact", () => {
    for (const name of ["old.doc", "old.xls", "old.ppt"]) expect(classifyLibraryImport(new File([""], name)).kind).toBe("resource");
  });
});
