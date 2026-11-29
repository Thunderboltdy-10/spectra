import { describe, expect, it } from "vitest";
import { AiTextReveal, revealedText, wordsAfter, wordsRevealedAt } from "../ai-reveal";

const words = (count: number) => Array.from({ length: count }, (_, index) => `word${index}`).join(" ");

describe("the pace of Spectra's writing", () => {
  it("starts at about 40 words a second and rises to 80", () => {
    expect(wordsRevealedAt(250)).toBeGreaterThan(9);
    expect(wordsRevealedAt(250)).toBeLessThan(12);
    const late = wordsRevealedAt(5_000) - wordsRevealedAt(4_000);
    expect(late).toBe(80);
  });

  it("shows a 400-word write in under 6 seconds", () => {
    expect(wordsRevealedAt(6_000)).toBeGreaterThanOrEqual(400);
    const reveal = new AiTextReveal(() => now);
    let now = 0;
    const text = words(400);
    reveal.frame([{ key: "b1", text }], () => "");
    now = 5_900;
    expect(reveal.frame([{ key: "b1", text }], () => "")[0]!.text).toBe(text);
  });

  it("never shows a paragraph in one frame", () => {
    let now = 0;
    const reveal = new AiTextReveal(() => now);
    const text = words(120);
    reveal.frame([{ key: "b1", text }], () => "");
    now = 16;
    const shown = reveal.frame([{ key: "b1", text }], () => "")[0]!.text;
    expect((shown.match(/\S+/g) ?? []).length).toBeLessThanOrEqual(1);
  });
});

describe("no flash", () => {
  it("keeps what was already on screen, and paces only the new words", () => {
    expect(revealedText("The cell divides", "The cell divides into two daughter cells", 2)).toBe("The cell divides into two ");
    expect(wordsAfter("The cell divides", "The cell divides into two daughter cells")).toBe(4);
  });

  it("keeps revealing after the write is saved, so the switch changes nothing on screen", () => {
    let now = 0;
    const reveal = new AiTextReveal(() => now);
    const text = words(200);
    reveal.frame([{ key: "b1", text }], () => "");
    now = 1_000;
    const during = reveal.frame([{ key: "b1", text }], () => "")[0]!.text;
    // The writer finished and the text is saved: the next frame has no live block.
    const after = reveal.frame([], () => text)[0]!.text;
    expect(after).toBe(during);
    expect(reveal.pending()).toBe(true);
    now = 10_000;
    expect(reveal.frame([], () => text)).toEqual([]);
    expect(reveal.pending()).toBe(false);
  });
});

describe("the person and the reveal", () => {
  it("shows the rest at once when the person types", () => {
    let now = 0;
    const reveal = new AiTextReveal(() => now);
    const text = words(200);
    reveal.frame([{ key: "b1", text }], () => "");
    now = 100;
    reveal.finish();
    // Still being written: shown in full, not started over.
    expect(reveal.frame([{ key: "b1", text }], () => "")[0]!.text).toBe(text);
    expect(reveal.frame([], () => text)).toEqual([]);
    expect(reveal.pending()).toBe(false);
  });

  it("does not pace under reduced motion", () => {
    const reveal = new AiTextReveal(() => 0);
    const text = words(200);
    expect(reveal.frame([{ key: "b1", text }], () => "", true)[0]!.text).toBe(text);
  });
});
