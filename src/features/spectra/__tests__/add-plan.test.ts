import { describe, expect, it } from "vitest";
import { alreadyHere, planLines, type AddPlanItem } from "../../../../shared/add-plan";
import { shelfByCompany, shelfByWords, type Shelf } from "../../../../shared/placement";
import { placesOf } from "../organization/add-sheet-plan";

const laptop = { kind: "computer" as const, name: "Laptop" };
const said = (items: AddPlanItem[], mode: "sync" | "copy" = "sync") => planLines(items, mode).map((line) => `${line.text} ${line.more ?? ""}`.trim());
const folder = (name: string, place: string | null = null) => ({ nodeId: `node-${name}`, name, place });

describe("what adding comes to, said before it happens", () => {
  it("says nothing when there is nothing to say", () => {
    expect(planLines([{ externalId: "a", name: "Recipes", folder: true, state: "new" }], "sync")).toEqual([]);
    expect(planLines([], "sync")).toEqual([]);
  });
  it("the same folder from a computer", () => {
    expect(said([{ externalId: "a", name: "IBDP1", folder: true, state: "joins", at: folder("IBDP1"), by: laptop }])).toEqual([
      "“IBDP1” already comes in from Laptop. The two become one folder. No file comes in twice, and it keeps syncing when that computer is off.",
    ]);
  });
  it("inside and around something that syncs", () => {
    expect(said([{ externalId: "a", name: "Physics", folder: true, state: "inside", at: folder("Physics", "IBDP1"), within: "IBDP1", by: laptop }])[0]).toContain("is part of “IBDP1”, which comes in from Laptop. It stays there.");
    expect(said([{ externalId: "a", name: "IBDP1", folder: true, state: "new", holds: [{ ...folder("Physics"), by: laptop }, { ...folder("Biology", "School"), by: null }] }])).toEqual([
      "“IBDP1” holds 2 folders you already have: “Physics” moves inside it, and “Biology” stays in School. The rest comes in around what's here. Nothing comes in twice.",
    ]);
  });
  it("already here: nothing to add, and Add leaves only those alone", () => {
    const here: AddPlanItem = { externalId: "a", name: "Physics", folder: true, state: "here", at: folder("Physics", "IBDP1"), within: "IBDP1" };
    const other: AddPlanItem = { externalId: "b", name: "Recipes", folder: true, state: "new" };
    expect(said([here])).toEqual(["“Physics” is already here: it came with “IBDP1”. It stays in step by itself, so there's nothing to add."]);
    expect([...alreadyHere([here, other], "sync")]).toEqual(["a"]);
    // A copy of something that syncs is made on purpose, and said.
    expect([...alreadyHere([here], "copy")]).toEqual([]);
    expect(said([here], "copy")[0]).toContain("A copy will be separate");
  });
});

describe("where a new thing belongs", () => {
  const shelves: Shelf[] = [
    { nodeId: "phys", name: "Physics HL", workspace: true }, { nodeId: "phys-labs", name: "Physics labs", workspace: false },
    { nodeId: "span", name: "Spanish B", workspace: true }, { nodeId: "fren", name: "French ab initio", workspace: true },
    { nodeId: "tok", name: "TOK", workspace: true }, { nodeId: "uni", name: "University", workspace: true },
  ];
  const at = (name: string, path?: string) => shelfByWords({ name, path }, shelves)?.nodeId ?? null;
  it("its own words, then the folders it comes from", () => {
    expect(at("Quantum physics.docx")).toBe("phys");
    expect(at("Physics labs week 3.docx")).toBe("phys-labs");
    expect(at("French oral.docx")).toBe("fren");
    expect(at("Week 3.docx", "IBDP1/Physics")).toBe("phys");
    expect(at("Spanish essay.docx", "IBDP1/Physics")).toBe("span");
  });
  it("leaves alone what nothing says, or two places say alike", () => {
    expect(at("Notes.docx")).toBeNull();
    expect(at("IBDP1")).toBeNull();
    expect(shelfByWords({ name: "Physics" }, [{ nodeId: "a", name: "Physics HL", workspace: true }, { nodeId: "b", name: "Physics SL", workspace: true }])).toBeNull();
  });
  it("the company it keeps, when most of it agrees", () => {
    const near = (title: string, similarity: number, ...places: string[]) => ({ title, similarity, places: places.map((name) => ({ nodeId: name, name })) });
    expect(shelfByCompany([near("Newton's laws", 0.6, "Mechanics", "Physics"), near("Momentum", 0.55, "Mechanics", "Physics"), near("Kant", 0.36, "TOK")])).toEqual({ nodeId: "Mechanics", name: "Mechanics", like: "Newton's laws" });
    expect(shelfByCompany([near("Newton's laws", 0.6, "Mechanics", "Physics"), near("Waves", 0.58, "Waves", "Physics")])?.name).toBe("Physics");
    expect(shelfByCompany([near("Newton's laws", 0.5, "Physics"), near("Kant", 0.5, "TOK")])).toBeNull();
    expect(shelfByCompany([near("Newton's laws", 0.4, "Physics")])).toBeNull();
    expect(shelfByCompany([])).toBeNull();
  });
  it("groups a pick by place", () => {
    const places = placesOf([{ id: "1", name: "A" }, { id: "2", name: "B" }, { id: "3", name: "C" }], (id) => (id === "2" ? { nodeId: null, name: "your Library" } : { nodeId: "p", name: "Physics" }));
    expect(places.map(({ place, names }) => [place.name, names])).toEqual([["Physics", ["A", "C"]], ["your Library", ["B"]]]);
  });
});
