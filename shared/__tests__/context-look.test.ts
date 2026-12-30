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
const read = (works: object[], workspaces: object[] = [], most = 6) => readLook(JSON.stringify({ works, spaces: workspaces }), context(), most);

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
    expect(made).not.toHaveProperty("why");
    expect(read([work("Physics IA", { why: "It is in your calendar for Thursday." })]).works[0]!.why).toBe("It is in your calendar for Thursday.");
  });
  it("never makes a space there is, and takes no more works than asked", () => {
    const found = read([work("One thing"), work("Second piece"), work("Third matter")], [{ name: "FISICA" }, { name: "History" }, { name: "history" }], 2);
    expect(found.works).toHaveLength(2);
    expect(found.workspaces.map(({ name }) => name)).toEqual(["History"]);
  });
  it("asks for spaces and reads them back, also under the older name", () => {
    const [{ content }] = lookPrompt(context(), { most: 6, setup: false });
    expect(content).toContain('"spaces":[');
    const history = [{ name: "History", from: "school" }];
    for (const key of ["spaces", "workspaces"])
      expect(readLook(JSON.stringify({ works: [], [key]: history }), context(), 6).workspaces).toEqual([{ name: "History", from: "school" }]);
  });

  it("names what no longer fits, and may say it again with its new day", () => {
    const waiting = [{ id: "card", title: "Chemistry lab", due: "2027-01-05" }];
    const found = readLook(JSON.stringify({ works: [work("Chemistry lab", { due: "2027-01-12" })], over: ["p1", "p9", 3] }), context({ waiting, works: ["Chemistry lab"] }), 6);
    expect(found).toMatchObject({ over: ["card"], works: [{ title: "Chemistry lab", dueDay: "2027-01-12" }] });
    expect(lookPrompt(context({ waiting }), { most: 2, setup: false })[1]!.content).toContain("p1: Chemistry lab, due 2027-01-05");
  });
  it("lets go of what was suggested for something taken off the calendar, unless it is still there somewhere", () => {
    const waiting = [{ id: "x", title: "Chemistry test: rates of reaction" }, { id: "y", title: "History essay" }];
    const over = (more: object) => readLook('{"works":[],"spaces":[]}', { ...context(), waiting, gone: ["Chemistry test: rates of reaction"], ...more }, 2).over;
    expect(over({ dates: [], tasks: [] })).toEqual(["x"]);
    expect(over({ dates: [{ title: "Chemistry test: rates of reaction", day: "2027-01-12" }] })).toEqual([]);
    const [, { content }] = lookPrompt({ ...context(), waiting, gone: ["Chemistry test: rates of reaction"] }, { most: 2, setup: false }) as [unknown, { content: string }];
    expect(content).toContain("Just taken off the calendar or finished:\n- Chemistry test: rates of reaction");
  });
  it("lets go of a waiting suggestion only for something that is really there to read", () => {
    const waiting = [{ id: "x", title: "Computer Science EE" }, { id: "y", title: "History essay", due: "2026-12-01" }];
    const over = (seen: string) => readLook(JSON.stringify({ over: [{ id: "p1", seen }] }), { ...context(), waiting, memory: "She handed in her Computer Science EE on Monday. Likes tea." }, 2).over;
    expect(over("handed in her Computer Science EE")).toEqual(["x"]);
    for (const seen of ["", "The Computer Science EE was cancelled", "Likes tea"]) expect(over(seen)).toEqual([]);
    expect(readLook('{"over":["p1","p2"]}', { ...context(), waiting, today: "2026-12-29" }, 2).over).toEqual(["y"]);
  });
  it("comes to nothing when the answer can't be read", () => {
    for (const text of ["", "no", "[]", '{"works":"many"}']) expect(readLook(text, context(), 6)).toEqual({ workspaces: [], works: [], over: [] });
    expect(readLook('```json\n{"works":[]}\n```', context(), 6)).toEqual({ workspaces: [], works: [], over: [] });
  });
});

it("tells the model what is there already and what was turned down", () => {
  const [, { content }] = lookPrompt(context(), { most: 2, setup: false }) as [unknown, { content: string }];
  for (const said of ["Economics IA", "Debate club", "Física, a class (3)", "Physics IA, Física, due 2027-01-07", "a1: Pendulum"]) expect(content).toContain(said);
});
