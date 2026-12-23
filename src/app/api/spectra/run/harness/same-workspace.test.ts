import { describe, expect, it } from "vitest";
import { sameWorkspace } from "../../../../../../shared/same-workspace";

const places = [
  { id: "bio", title: "IB Biology HL", isClass: true },
  { id: "chem", title: "Chemistry SL", isClass: true },
  { id: "ee", title: "Extended Essay" },
];

describe("a new workspace that would repeat one already there", () => {
  it("is the same name, whatever its case or accents", () => {
    expect(sameWorkspace(places, "extended essay")?.id).toBe("ee");
  });
  it("is the ManageBac class whose name holds it, when only one does", () => {
    expect(sameWorkspace(places, "Biology")?.id).toBe("bio");
    expect(sameWorkspace(places, "IB Chemistry SL 2026")?.id).toBe("chem");
  });
  it("is one of two that already share the name, never a third", () => {
    const twice = [{ id: "a", title: "History" }, { id: "b", title: "history", isClass: true }];
    expect(sameWorkspace(twice, "History")?.id).toBe("b");
    expect(sameWorkspace([{ id: "a", title: "Art" }, { id: "c", title: "Art" }], "art")?.id).toBe("a");
  });
  it("is nothing for a name of its own", () => {
    expect(sameWorkspace(places, "Physics")).toBeUndefined();
    expect(sameWorkspace(places, "Bio")).toBeUndefined();
  });
});
