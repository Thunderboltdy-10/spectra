import { describe, expect, it } from "vitest";
import { parseBlocks, serializeBlocks } from "../authoring/markdown";

const table = "| a | b |\n| --- | --- |\n| 1 | 2 |";

describe("the line that gives a table its look", () => {
  it("counts with a blank line above it, as it does right below the table", () => {
    const close = parseBlocks(`${table}\n{style=banded}\n\nAfter`);
    const apart = parseBlocks(`${table}\n\n{style=banded}\n\nAfter`);
    expect(serializeBlocks(apart)).toBe(serializeBlocks(close));
    expect(serializeBlocks(apart)).toContain("{lines=");
    expect(apart).toHaveLength(2);
  });

  it("is never left in the document as words", () => {
    const blocks = parseBlocks("First\n\n{style=banded}\n\nAfter");
    expect(blocks.map((block) => block.type)).toEqual(["paragraph", "paragraph"]);
    expect(JSON.stringify(blocks)).not.toContain("banded");
  });
});
