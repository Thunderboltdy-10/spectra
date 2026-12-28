import { expect, it } from "vitest";
import { matchNotes, type NoteHit } from "../organization/add-sheet-here";

const hit = (kind: NoteHit["kind"], name: string, within = ""): NoteHit => ({ id: `${kind}:${name}`, kind, name, within, notebookId: "n", target: name, synced: false, folder: false });
const hits = [hit("page", "Forces and motion", "Física › Mechanics"), hit("section", "Mechanics", "Física"), hit("notebook", "Física"), hit("page", "Energy", "Física › Mechanics")];
const names = (term: string) => matchNotes(hits, term).map((found) => found.name);

it("finds a notebook, section or page by name, whatever its accents", () => {
  expect(names("fisica")).toEqual(["Física"]);
  expect(names("mech")).toEqual(["Mechanics"]);
});

it("takes a word from what holds it, with one in the name itself", () => {
  expect(names("fisica energy")).toEqual(["Energy"]);
  expect(names("fisica chemistry")).toEqual([]);
  expect(names("  ")).toEqual([]);
});
