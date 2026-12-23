import { beforeEach, expect, it } from "vitest";
import { closeSetOfWork, reportLibrarySets, useLibrarySets } from "../library-sets";

beforeEach(() => useLibrarySets.setState({ sets: [], front: null, asked: null, making: null }));

it("closes the tab of a work that was removed, and no other", () => {
  reportLibrarySets([{ id: "tab-1", label: "Two notes" }, { id: "tab-2", label: "Field trip", unit: "work-2" }], "tab-1");
  closeSetOfWork("work-9");
  expect(useLibrarySets.getState().asked).toBeNull();
  closeSetOfWork("work-2");
  expect(useLibrarySets.getState().asked).toEqual({ id: "tab-2", to: "close" });
});
