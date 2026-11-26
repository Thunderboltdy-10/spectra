import { describe, expect, it } from "vitest";
import { stackWithoutTab } from "../pages/hub-tabs";

const hub = { kind: "hub", hubTabId: "library" };
const beside = (artifactId: string) => ({ kind: "artifact-split", hubTabId: "library", artifactId });
const opened = (artifactId: string) => ({ kind: "artifact-tab", hubTabId: null, artifactId, opened: true as const });

describe("closing a tab", () => {
  it("goes back to the page it was opened from, past the panel it grew out of", () => {
    const { stack, opener } = stackWithoutTab([hub, beside("a"), opened("a")], "a", () => true);
    expect(stack).toEqual([hub]);
    expect(opener).toBe(0);
  });

  it("goes back to the work an embed was opened from, while that one is open", () => {
    const steps = [hub, opened("a"), opened("b")];
    expect(stackWithoutTab(steps, "b", () => true).opener).toBe(1);
    expect(stackWithoutTab(steps, "b", () => false).opener).toBe(-1);
  });

  it("leaves one step where closing would repeat a place", () => {
    const { stack, opener } = stackWithoutTab([hub, opened("a"), hub], "a", () => true);
    expect(stack).toEqual([hub]);
    expect(opener).toBe(0);
  });
});
