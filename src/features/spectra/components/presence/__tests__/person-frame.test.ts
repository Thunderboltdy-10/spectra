import { describe, expect, it } from "vitest";
import { idleState } from "../../../collaboration/interaction-model";
import type { CollaborationPresence } from "../../../collaboration/types";
import { personFrame } from "../person-frame";

const actor = { clientId: "teacher", kind: "human" as const, name: "Teacher" };
const person = (more: Partial<CollaborationPresence>): CollaborationPresence => ({ clientId: actor.clientId, name: actor.name, actorKind: "human", ...more });
const caret = (offset: number) => ({ kind: "text" as const, collapsed: true, ranges: [{ blockId: "docx:p:1", startOffset: offset, endOffset: offset }] });

describe("what a person is doing, for their cursor", () => {
  it("is their caret in a document, also when their controls say nothing", () => {
    const frame = personFrame(person({ interactionState: idleState(actor), selection: caret(12) }), "work")!;
    expect(frame.act).toEqual({ kind: "caret", point: { offset: 12 } });
    expect(frame.target).toMatchObject({ artifactId: "work", path: "/blocks/id:docx%3Ap%3A1/text" });
  });

  it("is what a control says while one is being used", () => {
    const pressing = { ...idleState(actor), lifecycle: "active" as const, act: { kind: "press" as const }, press: "Bold", target: { artifactId: "work", primitive: "button" as const, path: "/" } };
    expect(personFrame(person({ interactionState: pressing, selection: caret(12) }), "work")).toBe(pressing);
  });

  it("is everything they have selected, over several paragraphs", () => {
    const ranges = [{ blockId: "a", startOffset: 4, endOffset: 9 }, { blockId: "b", startOffset: 0, endOffset: 3 }];
    const frame = personFrame(person({ selection: { kind: "text", collapsed: false, ranges } }), "work")!;
    expect(frame.act).toEqual({ kind: "select", span: { anchor: { offset: 0 }, head: { offset: 3 } } });
    expect(frame.alsoSelected).toEqual([{ path: "/blocks/id:a/text", span: { anchor: { offset: 4 }, head: { offset: 9 } } }]);
  });

  it("is where their pointer is when they are not writing", () => {
    const frame = personFrame(person({ cursor: { x: 0.5, y: 0.5, mode: "pointer", anchor: { kind: "address", id: "B4", offsetX: 0.2, offsetY: 0.6 } } }), "work")!;
    expect(frame.act).toEqual({ kind: "hover", at: { x: 0.2, y: 0.6 } });
    expect(frame.target?.path).toBe("/sheets/-/cells/B4");
  });
});
