import { describe, expect, it } from "vitest";
import { lookPrompt, readLook, sameWork, type LookContext } from "../context-look";

const context = (over: Partial<LookContext> = {}): LookContext => ({
  today: "2026-12-28",
  workspaces: [{ name: "Física", holds: 3, isClass: true }],
  works: ["Economics IA"],
  declined: ["Debate club"],
  tasks: [{ title: "Physics IA", className: "Física", due: "2027-01-07" }],
  dates: [],
  artifacts: [{ id: "one", title: "Pendulum", type: "document", changed: "2026-12-20" }],
  memory: "Plays the drums.",
  ...over,
});
const work = (title: string, over: object = {}) => ({ title, goal: "Done.", due: "", next: "", uses: [], from: "school", ...over });
const read = (works: object[], workspaces: object[] = [], most = 6) => readLook(JSON.stringify({ works, workspaces: workspaces }), context(), most);

describe("the same work under another name", () => {
  it("is told by its words, whatever their order, accents or small words", () => {
    expect(sameWork("Economics IA", "The Economics IA on sugar tax")).toBe(true);
    expect(sameWork("Ensayo de Física", "ensayo fisica")).toBe(true);
    expect(sameWork("Economics IA", "Biology IA")).toBe(false);
  });
  it("keeps numbered ones apart", () => {
    expect(sameWork("Problem set 4", "Problem set 5")).toBe(false);
  });
});

describe("what a look brings back", () => {
  it("leaves out what they have or turned down, and says each once", () => {
    expect(read([work("Economics IA draft"), work("Debate club motions"), work("Physics IA"), work("Physics IA evaluation")]).works.map(({ title }) => title)).toEqual(["Physics IA"]);
  });
  it("keeps only days to come and things that are there", () => {
    const [made] = read([work("Physics IA", { due: "2026-01-01", uses: ["a1", "a9", 4] })]).works;
    expect(made).toMatchObject({ artifactIds: ["one"], from: "school" });
    expect(made).not.toHaveProperty("dueDay");
    expect(read([work("Physics IA", { due: "2027-01-07" })]).works[0]!.dueDay).toBe("2027-01-07");
  });
  it("never makes a space there is, and takes no more works than asked", () => {
    const found = read([work("One thing"), work("Second piece"), work("Third matter")], [{ name: "FISICA" }, { name: "History" }, { name: "history" }], 2);
    expect(found.works).toHaveLength(2);
    expect(found.workspaces.map(({ name }) => name)).toEqual(["History"]);
  });
  it("comes to nothing when the answer can't be read", () => {
    for (const text of ["", "no", "[]", '{"works":"many"}']) expect(readLook(text, context(), 6)).toEqual({ workspaces: [], works: [] });
    expect(readLook('```json\n{"works":[]}\n```', context(), 6)).toEqual({ workspaces: [], works: [] });
  });
});

it("tells the model what is there already and what was turned down", () => {
  const [, { content }] = lookPrompt(context(), { most: 2, setup: false }) as [unknown, { content: string }];
  for (const said of ["Economics IA", "Debate club", "Física, a class (3)", "Physics IA, Física, due 2027-01-07", "a1: Pendulum"]) expect(content).toContain(said);
});
