import { describe, expect, it } from "vitest";
import { shortcutMatchesEvent } from "../commands/dispatch";
import { runningHeads } from "../files/print-pdf";

const press = (key: string, held: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {}) =>
  ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...held }) as KeyboardEvent;

describe("a shortcut answers its own keys only", () => {
  it("never answers a plain letter's shortcut to Ctrl and that letter", () => {
    // The presenter's pointer is P; Ctrl+P is Print.
    expect(shortcutMatchesEvent(press("p", { ctrlKey: true }), "P")).toBe(false);
    expect(shortcutMatchesEvent(press("p"), "P")).toBe(false);
  });

  it("wants every key it names and no other", () => {
    expect(shortcutMatchesEvent(press("p", { ctrlKey: true }), "Mod+P")).toBe(true);
    expect(shortcutMatchesEvent(press("p", { metaKey: true }), "Mod+P")).toBe(true);
    expect(shortcutMatchesEvent(press("P", { ctrlKey: true, shiftKey: true }), "Mod+P")).toBe(false);
    expect(shortcutMatchesEvent(press("P", { ctrlKey: true, shiftKey: true }), "Mod+Shift+P")).toBe(true);
    expect(shortcutMatchesEvent(press("p", { ctrlKey: true, altKey: true }), "Mod+P")).toBe(false);
  });
});

describe("headers and footers on paper", () => {
  const look = { header: "12mm", footer: "12mm", font: "serif" };

  it("puts each stop in its own margin and lets the printer count the pages", () => {
    const css = runningHeads({ header: "Biology IA\t\tCandidate 001", footer: "\tPage {PAGE} of {NUMPAGES}" } as never, look);
    expect(css).toContain('@top-left { content: "Biology IA"');
    expect(css).toContain('@top-right { content: "Candidate 001"');
    expect(css).toMatch(/@bottom-center \{ content: "Page " counter\(page\) " of " counter\(pages\)/u);
  });

  it("gives a first page of its own its own words, and says nothing where there are none", () => {
    const css = runningHeads({ header: "Running", firstHeader: "" } as never, look);
    expect(css).toMatch(/@page :first \{ @top-left \{ content: none/u);
    expect(runningHeads({} as never, look)).toBe("");
  });
});
