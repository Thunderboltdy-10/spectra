import { describe, expect, it } from "vitest";
import type { IndexRow } from "../library-index/index-query";
import { placesFor } from "../find/find-places";
import { understand } from "../library-index/understand";
import { destinationRows, findGroups, flatRows, scopedGroups, type FindAction, type FindInput } from "../find/find-rows";

const node = (partial: Partial<IndexRow> & Pick<IndexRow, "nodeId" | "name" | "kind">): IndexRow =>
  ({ parentId: null, order: 0, updatedAt: 0, ...partial }) as IndexRow;

const places = placesFor({ schoolAdmin: false, operator: false });
const actions: FindAction[] = [{ id: "new:document", label: "New document", glyph: "document", words: ["create"] }];
const noon = new Date(2026, 11, 29, 12).getTime();
const input = (patch: Partial<FindInput>): FindInput => ({
  query: "",
  places,
  commands: [],
  actions,
  indexRows: [],
  semantic: [],
  recent: [],
  outside: [],
  looks: [],
  ...patch,
});

describe("Ctrl+K rows", () => {
  it("shows things chosen by kind and day, and says what it looked for", () => {
    const query = "slides from last week";
    const groups = findGroups(input({ query, asked: understand(query, { now: noon }), indexRows: [node({ nodeId: "n1", name: "Waves", kind: "work", sourceId: "w1", typeKey: "presentation" })] }));
    expect(groups[0]).toMatchObject({ title: "In your Library: Slides, Last week", rows: [{ label: "Waves" }] });
  });

  it("keeps a search that was wholly understood a search, however long it is", () => {
    const query = "my slides from the last week";
    const rows = flatRows(findGroups(input({ query, asked: understand(query, { now: noon }) })));
    expect(rows.at(-1)).toMatchObject({ kind: "ask" });
  });

  it("finds a work by its name, before the artifacts that only share a word", () => {
    const rows = flatRows(
      findGroups(
        input({
          query: "biology test",
          works: [{ id: "u1", name: "Biology test", artifactIds: [] }],
          indexRows: [node({ nodeId: "n1", name: "Old biology test", kind: "work", sourceId: "w1", typeKey: "quiz" })],
        }),
      ),
    );
    expect(rows[0]).toMatchObject({ label: "Biology test", within: "Works", thing: { type: "unit", workUnitId: "u1" } });
  });

  it("opens on recent things, then what to do, then the pages", () => {
    const groups = findGroups(input({ recent: [node({ nodeId: "n1", name: "Essay", kind: "work", sourceId: "w1", typeKey: "document" })] }));
    expect(groups.map((group) => group.key)).toEqual(["recent", "do", "places"]);
    expect(groups.at(-1)?.rows.every((row) => row.kind === "place")).toBe(true);
  });

  it("ends a name search with asking Spectra", () => {
    const rows = flatRows(findGroups(input({ query: "biology", indexRows: [node({ nodeId: "f1", name: "Biology", kind: "folder" })] })));
    expect(rows.at(-1)).toMatchObject({ kind: "ask", text: "biology" });
  });

  it("puts asking Spectra first when the query reads as a question, so Enter asks", () => {
    const rows = flatRows(
      findGroups(input({ query: "where do I change my AI model", indexRows: [node({ nodeId: "f1", name: "AI model notes", kind: "folder" })] })),
    );
    expect(rows[0]).toMatchObject({ kind: "ask", text: "where do I change my AI model" });
  });

  it("puts the group with the best match first", () => {
    const groups = findGroups(
      input({
        query: "biology",
        indexRows: [node({ nodeId: "f1", name: "Biology", kind: "folder", parentPath: ["School"] })],
      }),
    );
    expect(groups[0]?.key).toBe("things");
    expect(groups[0]?.rows[0]).toMatchObject({ label: "Biology", within: "School", container: true });
  });

  it("shows a thing once when the index and the meaning search both find it", () => {
    const rows = flatRows(
      findGroups(
        input({
          query: "cells",
          indexRows: [node({ nodeId: "n1", name: "Cells", kind: "work", sourceId: "w1", typeKey: "document" })],
          semantic: [{ id: "w1", kind: "artifact", title: "Cells", params: {}, rank: 0 } as never],
        }),
      ),
    );
    expect(rows.filter((row) => row.kind === "thing")).toHaveLength(1);
  });

  it("lists what isn't in the Library yet after what is", () => {
    const groups = findGroups(
      input({
        query: "notes",
        indexRows: [node({ nodeId: "n1", name: "Notes", kind: "work", sourceId: "w1", typeKey: "document" })],
        outside: [{ id: "p1", title: "Lab notes", sourceKey: "cloud:c1", sourceName: "Notion", glyph: "notion", state: "ready" }],
        looks: [{ sourceKey: "cloud:g1", name: "Google Drive", glyph: "drive" }],
      }),
    );
    const keys = groups.map((group) => group.key);
    expect(keys.indexOf("outside")).toBeGreaterThan(keys.indexOf("things"));
    expect(keys.at(-1)).toBe("ask");
    expect(groups.find((group) => group.key === "outside")?.rows.map((row) => row.label)).toEqual(["Lab notes", "Look in Google Drive"]);
  });

  it("offers the Library and matching folders as destinations, never what is moving", () => {
    const rows = destinationRows(
      [
        node({ nodeId: "f1", name: "Biology", kind: "folder" }),
        node({ nodeId: "f2", name: "Bio essay", kind: "folder" }),
        node({ nodeId: "w1", name: "Biology notes", kind: "work", sourceId: "w1" }),
      ],
      "bio",
      new Set(["f2"]),
    );
    expect(rows.map((row) => row.label)).toEqual(["Biology"]);
    expect(destinationRows([], "", new Set())[0]).toMatchObject({ label: "Library", nodeId: null });
  });

  it("lists what is inside a folder it is narrowed to, and still asks Spectra", () => {
    const inside = [node({ nodeId: "w1", name: "Cells", kind: "work", sourceId: "w1" }), node({ nodeId: "w2", name: "Genetics", kind: "work", sourceId: "w2" })];
    const empty = scopedGroups(inside, "");
    expect(empty.map((group) => group.title)).toEqual(["In here"]);
    expect(flatRows(empty).map((row) => row.label)).toEqual(["Cells", "Genetics"]);
    const typed = flatRows(scopedGroups(inside.slice(1), "gen"));
    expect(typed.map((row) => row.kind)).toEqual(["thing", "ask"]);
    expect(scopedGroups([], "")).toEqual([]);
  });
});
