import { describe, expect, it } from "vitest";
import { shortcutMatchesEvent } from "../commands/dispatch";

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
