import { describe, expect, it } from "vitest";
import { arrangeSections } from "./arrange-sections";

const all = (["a", "b", "c"] as const).map((id) => ({ id, label: id, detail: "", shown: id !== "c" }));
const said = (saved: Array<{ id: string; shown: boolean }>) => arrangeSections(all, saved).map(({ id, shown }) => `${id}${shown ? "" : "-"}`).join(" ");

describe("a page put together by its person", () => {
  it("is as it comes until something is saved, then in their order", () => {
    expect(said([])).toBe("a b c-");
    expect(said([{ id: "c", shown: true }, { id: "a", shown: false }, { id: "b", shown: true }])).toBe("c a- b");
  });
  it("puts a section they haven't seen where the page has it, and forgets one that is gone", () => {
    expect(said([{ id: "gone", shown: true }, { id: "c", shown: true }, { id: "a", shown: true }])).toBe("c a b");
    expect(said([{ id: "a", shown: true }, { id: "a", shown: false }])).toBe("a b c-");
  });
  it("leaves a page empty that was emptied", () => {
    expect(said([{ id: "a", shown: false }])).toBe("a- b- c-");
  });
});
