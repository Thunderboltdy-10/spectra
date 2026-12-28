import { describe, expect, it } from "vitest";
import { DEVICE_ADD_LIMIT, deviceFiles, droppedFiles, foldersFor } from "../organization/file-drop";

describe("files added from a device", () => {
  it("leave out hidden files and count what is past the limit", () => {
    const files = [{ name: ".DS_Store" }, ...Array.from({ length: DEVICE_ADD_LIMIT + 5 }, (_, index) => ({ name: `f${index}.pdf` }))];
    const { kept, left } = deviceFiles(files);
    expect(kept).toHaveLength(DEVICE_ADD_LIMIT);
    expect(left).toBe(5);
    expect(deviceFiles([{ name: "a.pdf" }]).left).toBe(0);
  });
});

const file = (name: string) => ({ isFile: true, isDirectory: false, name, file: (done: (file: File) => void) => done(new File(["x"], name)) });
const folder = (name: string, inside: unknown[]) => ({
  isFile: false,
  isDirectory: true,
  name,
  createReader: () => {
    // The browser hands a folder over in parts.
    const parts = [inside.slice(0, 1), inside.slice(1)].filter((part) => part.length);
    return { readEntries: (done: (part: unknown[]) => void) => done(parts.shift() ?? []) };
  },
});
const held = (entries: { name: string }[]) =>
  ({ files: entries.map(({ name }) => new File(["x"], name)), items: entries.map((entry) => ({ kind: "file", webkitGetAsEntry: () => entry })) }) as unknown as DataTransfer;

describe("a folder let go on the Library", () => {
  it("comes with everything in it, and the files beside it", async () => {
    const got = await droppedFiles(held([folder("Practicals", [file("Method.docx"), folder("Week 1", [file("Results.xlsx"), file(".DS_Store")])]), file("Notes.docx")]));
    expect(got.map((each) => [each.folder, each.name])).toEqual([["Practicals", "Method.docx"], ["Practicals/Week 1", "Results.xlsx"], ["", "Notes.docx"]]);
  });

  it("makes each folder once, inside the one it was in", async () => {
    const made: [string, string | null][] = [];
    const places = await foldersFor(["Practicals", "Practicals/Week 1", "", "Practicals"], "here", async (name, parent) => {
      made.push([name, parent]);
      return `id-${name}`;
    });
    expect(made).toEqual([["Practicals", "here"], ["Week 1", "id-Practicals"]]);
    expect(places.get("Practicals/Week 1")).toBe("id-Week 1");
    expect(places.get("")).toBe("here");
  });

  it("gives no place to what was in a folder that couldn't be made", async () => {
    const places = await foldersFor(["Practicals/Week 1"], null, async () => { throw new Error("offline"); });
    expect(places.has("Practicals/Week 1")).toBe(false);
  });
});
