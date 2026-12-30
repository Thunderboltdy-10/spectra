import { describe, expect, it } from "vitest";
import { thinkingBlocks, thinkingLine } from "../../components/progress-trace";

const line = (text: string, streaming = false) => thinkingLine(thinkingBlocks(text), streaming);

describe("a folded stretch of thinking", () => {
  const twice = "**Reading the draft**\n\nIt has three parts.\n\n**Checking the dates**\n\nOne is wrong.";

  it("says what it is on while it goes on, and how it began afterwards", () => {
    expect(line(twice, true)).toMatchObject({ heading: true, text: "Checking the dates" });
    expect(line(twice)).toMatchObject({ heading: true, text: expect.stringMatching(/the draft$/) });
  });

  it("is one line of the words themselves when there are no headings", () => {
    expect(line("First this.\nThen that.")!.text).not.toContain("\n");
    expect(line("Old idea.\n\nNew idea.", true)!.text).toBe("New idea.");
    expect(line("Old idea.\n\nNew idea.")!.text).toBe("Old idea.");
  });

  it("is nothing when nothing was thought", () => {
    expect(line("")).toBeNull();
  });
});
