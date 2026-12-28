import { describe, expect, it } from "vitest";
import { cardLine, facesOf, groupsOf, inProgress, resumeOf, waysOn, type WorkUnitRead } from "../work-unit-model";

const link = (artifactId: string, role: string) => ({ artifactId, role, title: artifactId, type: "document", canEdit: true, updatedAt: 1 });
const unit = (more: Record<string, unknown>) => ({ workUnitId: "u", title: "IA", links: [], options: [], openQuestions: [], criteria: [], cardMessage: "", status: "active", updatedAt: 1, notFor: [], ...more }) as unknown as WorkUnitRead;

describe("a work on its card and page", () => {
  it("groups by what each is for, leaving out what holds nothing", () => {
    const groups = groupsOf(unit({ links: [link("a", "material"), link("b", "draft"), link("c", "draft")] }).links);
    expect(groups.map((group) => group.links.length)).toEqual([2, 1]);
  });

  it("shows two papers and counts the rest", () => {
    const { faces, more } = facesOf(unit({ links: ["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => link(id, "material")) }).links);
    expect([faces.length, more]).toEqual([2, 6]);
  });

  it("says what was done last and what comes next, and only the next when both are too long", () => {
    const short = unit({ links: [link("Draft", "draft")], next: { text: "Label the diagram" } });
    expect(cardLine(short)).toEqual({ last: "You last changed Draft.", next: "Label the diagram." });
    expect(cardLine(unit({ links: [link("Draft", "draft")], next: { text: "x".repeat(140) } })).last).toBe("");
    expect(cardLine(unit({ told: true, cardMessage: "The draft argues one thing. And more." })).last).toBe("The draft argues one thing.");
  });

  it("offers the next step first, and always one more way on", () => {
    const only = waysOn(unit({ links: [link("a", "material")], next: { text: "Read it" } }), null);
    expect(only.map((way) => way.key)).toEqual(["next", "else"]);
    const many = waysOn(unit({ links: [link("a", "draft"), link("b", "criteria"), link("c", "practice")], next: { text: "Write" }, options: [{ text: "Revise" }] }), null);
    expect(many.map((way) => way.key)).toEqual(["next", "option:Revise", "criteria", "practice"]);
  });

  it("lists what was worked on last first, whatever is due, without finished ones", () => {
    const list = [unit({ workUnitId: "old", workedAt: 1 }), unit({ workUnitId: "new", workedAt: 5 }), unit({ workUnitId: "due", workedAt: 3, dueDay: "2027-01-10" }), unit({ workUnitId: "done", status: "completed" })];
    expect(inProgress(list).map((each) => each.workUnitId)).toEqual(["new", "due", "old"]);
  });

  it("goes on at the next step, and puts back only what was laid side by side and is still in it", () => {
    expect(resumeOf(unit({ links: [link("a", "draft"), link("b", "evidence")], next: { text: "Label it", artifactId: "b" } }))).toMatchObject({ front: "b", open: [] });
    expect(resumeOf(unit({ links: [link("a", "draft")], arrangement: { open: ["gone", "a"], side: [] } }))).toMatchObject({ front: "a", open: [] });
    expect(resumeOf(unit({ links: [link("a", "draft"), link("b", "evidence")], arrangement: { open: ["a", "gone", "b"], side: [] } })).open).toEqual(["a", "b"]);
  });
});
