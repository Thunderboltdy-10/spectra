import { describe, expect, it } from "vitest";
import type { ProposalRead } from "../../../../convex/proposals";
import { suggestionLine } from "../proposals/proposal-words";
import { suggestedAt, suggestedFor, suggestionKind } from "../proposals/suggestions";

const read = (over: object) => ({ places: [], renames: [], works: [], at: [], needs: [], title: "", ...over }) as unknown as ProposalRead;
const item = (artifactId: string) => ({ id: `node-${artifactId}`, artifactId, title: artifactId, kind: "work", from: null, fromId: null });
const library = { id: "top", kind: "library", name: "Library", isNew: false, into: null, items: [] };
const physics = { id: "p", kind: "workspace", name: "Physics", isNew: false, nodeId: "physics", into: null, items: [item("waves")] };
const optics = { id: "key:o", key: "o", kind: "folder", name: "Optics", isNew: true, into: "p", items: [item("lenses")] };
const biology = { id: "key:b", key: "b", kind: "workspace", name: "Biology", isNew: true, into: null, items: [] };

describe("where a suggestion stands", () => {
  it("is among what it would make", () => {
    expect(suggestionKind(read({ works: [{ title: "Lab report", artifacts: [] }] }))).toBe("work");
    expect(suggestionKind(read({ places: [biology] }))).toBe("workspace");
    expect(suggestionKind(read({ places: [optics] }))).toBe("folder");
    expect(suggestionKind(read({ renames: [{ id: "a", from: "x", name: "y" }] }))).toBe("tidy");
  });

  it("is on the shelf of the place it would be in, and nowhere else", () => {
    const folder = read({ places: [{ ...physics, items: [] }, optics] });
    expect(suggestedAt(folder, "physics")).toBe(true);
    expect(suggestedAt(folder, null)).toBe(false);
    expect(suggestedAt(read({ places: [biology] }), null)).toBe(true);
    expect(suggestedAt(read({ setUp: { works: [] } }), null)).toBe(false);
  });
});

describe("what is suggested for one artifact", () => {
  it("says what would happen to it, and nothing for the others", () => {
    expect(suggestedFor(read({ places: [physics] }), "waves")).toBe("Move it to Physics");
    expect(suggestedFor(read({ places: [optics] }), "lenses")).toBe("Put it in a new folder, Optics");
    // What the code calls a workspace, people read as a space.
    const made = read({ places: [{ ...biology, items: [item("cells")] }] });
    expect(suggestedFor(made, "cells")).toBe("Put it in a new space, Biology");
    expect(suggestionLine(made).line).toBe("A new space for 1 item.");
    expect(suggestedFor(read({ places: [{ ...library, items: [item("waves")] }] }), "waves")).toBe("Move it to the top of your Library");
    expect(suggestedFor(read({ renames: [{ id: "n", artifactId: "waves", from: "New Document", name: "Wave notes" }] }), "waves")).toBe("Rename it to Wave notes");
    expect(suggestedFor(read({ works: [{ title: "Lab report", artifacts: [{ artifactId: "waves" }] }] }), "waves")).toBe("Start a work with it, Lab report");
    expect(suggestedFor(read({ places: [physics] }), "lenses")).toBeNull();
  });
});
