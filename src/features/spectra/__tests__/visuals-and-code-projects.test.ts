import { describe, expect, it } from "vitest";
import { answerFromIndex, hiddenThere, passes, typeThere, type IndexRow } from "../library-index/index-query";
import { understand } from "../library-index/understand";
import { presentWork } from "../artifacts/presentation";
import { hiddenTypesLabel } from "../organization/hidden-types";
import { workTypeFilters } from "../organization/node-identity";

const row = (nodeId: string, nativeFormat?: string, typeKey = "code") =>
  ({ nodeId, kind: "work", name: nodeId, typeKey, parentId: null, activityAt: 1_790_000_000_000, updatedAt: 1, orderKey: nodeId, sourceId: nodeId, source: { blueprintKey: typeKey, available: true, owned: true, ...(nativeFormat ? { nativeFormat } : {}) } }) as unknown as IndexRow;
const rows = [row("Snake game"), row("Orbits", "visual"), row("Essay", undefined, "document")];
const found = (words: string) => {
  const { words: term, narrow } = understand(words, { now: Date.now(), names: { spaces: [], works: [] } });
  return answerFromIndex(new Map(rows.map((each) => [each.nodeId as string, each])), { kind: "search", term, narrow }).map((each) => each.name);
};

describe("Visuals and code projects are two kinds", () => {
  it("each has its own name", () => {
    expect([presentWork("code").label, presentWork("code", undefined, "visual").label]).toEqual(["Code project", "Visual"]);
    expect(workTypeFilters.filter(({ key }) => key === "code" || key === "visual").map(({ label }) => label)).toEqual(["Code project", "Visual"]);
    expect(hiddenTypesLabel(["code"])).toBe("Code projects hidden");
    expect(hiddenTypesLabel(["visual"])).toBe("Visuals hidden");
  });

  it("one out of sight leaves the other", () => {
    const left = (hiddenTypes: string[]) => rows.filter((each) => passes(each, { hiddenTypes })).map((each) => each.name);
    expect(left(["code"])).toEqual(["Orbits", "Essay"]);
    expect(left(["visual"])).toEqual(["Snake game", "Essay"]);
    expect(rows.filter((each) => passes(each, { typeFilter: "visual" })).map((each) => each.name)).toEqual(["Orbits"]);
  });

  it("asks the server, which knows one name for both, only for what it can tell apart", () => {
    expect(hiddenThere(["code", "planner_task"])).toEqual(["planner_task"]);
    expect(hiddenThere(["visual"])).toBeUndefined();
    expect(hiddenThere(["code", "visual"])).toEqual(["code"]);
    expect([typeThere("visual"), typeThere("quiz"), typeThere(undefined)]).toEqual(["code", "quiz", undefined]);
  });

  it("a search for one finds only that one", () => {
    expect(found("visuals")).toEqual(["Orbits"]);
    expect(found("code projects")).toEqual(["Snake game"]);
  });
});
