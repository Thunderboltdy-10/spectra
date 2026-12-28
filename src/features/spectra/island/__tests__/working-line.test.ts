import { describe, expect, it } from "vitest";
import { doingNow, workingLine } from "../working-line";

describe("what a thread is doing, in one line", () => {
  it("names thinking by the heading it is under, also when two parts come glued together", () => {
    const summary = "**Checking the draft**\n\nIt is a **bold** claim.**Refining the layout**\n\nShorter.";
    expect(doingNow({ kind: "thinking", title: "Thinking", summary })).toBe("Refining the layout");
    expect(doingNow({ kind: "thinking", title: "Thinking", summary: "No heading yet, only a **bold** word" })).toBe("Thinking");
    expect(doingNow({ title: "Reading *Physics progress*" })).toBe("Reading *Physics progress*");
    expect(doingNow(undefined)).toBeUndefined();
  });

  it("reads as one line", () => {
    expect(workingLine("Reading *Physics progress*.")).toBe("Reading Physics progress…");
    expect(workingLine("")).toBe("Working…");
  });
});
