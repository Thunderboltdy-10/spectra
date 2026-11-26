import { describe, expect, it } from "vitest";
import { mergeText } from "../text-merge";

describe("merging a note both sides changed", () => {
  const base = "# Biology\n- Cells\n- Osmosis\n- Diffusion";

  it("keeps edits to different lines from both sides", () => {
    const ours = "# Biology\n- Cells and organelles\n- Osmosis\n- Diffusion";
    const theirs = "# Biology\n- Cells\n- Osmosis\n- Diffusion\n- Active transport";
    expect(mergeText(base, ours, theirs)).toBe("# Biology\n- Cells and organelles\n- Osmosis\n- Diffusion\n- Active transport");
  });

  it("keeps edits to different words of the same line", () => {
    expect(mergeText("The exam is on Friday", "The final exam is on Friday", "The exam is on Monday")).toBe("The final exam is on Monday");
  });

  it("keeps both lines when both sides rewrote the same words", () => {
    expect(mergeText("Due Friday", "Due Monday", "Due Tuesday")).toBe("Due Monday\nDue Tuesday");
    expect(mergeText("a\nDue Friday\nb", "a\nDue Monday\nb", "a\nDue Tuesday\nc")).toBe("a\nDue Monday\nDue Tuesday\nc");
  });

  it("does not take OneNote's way of writing the same words for an edit", () => {
    expect(mergeText("- **Cells** divide", "- **Cells** divide fast", "- Cells divide")).toBe("- **Cells** divide fast");
  });

  it("keeps an edit to a line the other side removed", () => {
    expect(mergeText("a\nb", "a", "a\nb, with more")).toBe("a\nb, with more");
  });

  it("takes one side's change when the other changed nothing, and one copy of the same change", () => {
    expect(mergeText(base, base, "x")).toBe("x");
    expect(mergeText(base, "x", base)).toBe("x");
    const both = `${base}\n- Same`;
    expect(mergeText(base, both, both)).toBe(both);
  });

  it("does not interleave two lines added at the same place", () => {
    expect(mergeText("a\nb", "a\nmine\nb", "a\ntheirs\nb")).toBe("a\nmine\ntheirs\nb");
  });

  it("keeps a deletion on one side and an edit elsewhere on the other", () => {
    expect(mergeText(base, "# Biology\n- Cells\n- Diffusion", "# Biology\n- Cells\n- Osmosis\n- Diffusion (passive)"))
      .toBe("# Biology\n- Cells\n- Diffusion (passive)");
  });
});
