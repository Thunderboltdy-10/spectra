import { describe, expect, it } from "vitest";
import { sameWorkspace } from "./effects";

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
  it("is nothing for a name of its own", () => {
    expect(sameWorkspace(places, "Physics")).toBeUndefined();
    expect(sameWorkspace(places, "Bio")).toBeUndefined();
  });
});
