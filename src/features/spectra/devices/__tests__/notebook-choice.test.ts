import { describe, expect, it } from "vitest";
import { pickedWords, pickPage, pickSection } from "../onenote-notebooks";

const page = (id: string) => ({ id, name: id, level: 1 });
const sections = [
  { id: "s1", name: "Cells", pages: [page("p1"), page("p2")] },
  { id: "s2", name: "Genes", pages: [page("p3")] },
] as unknown as Parameters<typeof pickSection>[1];
const whole = { whole: true, sections: new Set<string>(), pages: new Set<string>() };
const plain = (picked: ReturnType<typeof pickPage>) => ({ whole: picked.whole, sections: [...picked.sections], pages: [...picked.pages] });

describe("what of a notebook syncs", () => {
  it("unticking one page of the whole notebook keeps every other one", () => {
    expect(plain(pickPage(whole, sections, sections[0]!, "p1", false))).toEqual({ whole: false, sections: ["s2"], pages: ["p2"] });
  });
  it("every page of a section ticked is the section", () => {
    const one = pickPage({ whole: false, sections: new Set(), pages: new Set() }, sections, sections[0]!, "p1", true);
    expect(plain(one)).toEqual({ whole: false, sections: [], pages: ["p1"] });
    expect(plain(pickPage(one, sections, sections[0]!, "p2", true))).toEqual({ whole: false, sections: ["s1"], pages: [] });
  });
  it("a section takes its pages with it, on and off", () => {
    const some = { whole: false, sections: new Set(["s2"]), pages: new Set(["p1"]) };
    expect(plain(pickSection(some, sections, sections[0]!, true))).toEqual({ whole: false, sections: ["s2", "s1"], pages: [] });
    expect(plain(pickSection(some, sections, sections[0]!, false))).toEqual({ whole: false, sections: ["s2"], pages: [] });
  });
  it("says what the choice comes to", () => {
    expect(pickedWords({ sections: new Set(["a", "b"]), pages: new Set(["c"]) })).toBe("2 sections and 1 page");
  });
});
