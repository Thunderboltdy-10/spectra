import { describe, expect, it } from "vitest";
import { acceleratorFrom } from "../desktop/overlay-shortcut-control";

const press = (code: string, mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", boolean>> = {}) => ({
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
  code,
});

describe("the overlay shortcut recorder", () => {
  it("writes a combination the way the app reads it", () => {
    expect(acceleratorFrom(press("Space", { ctrlKey: true }))).toBe("Ctrl+Space");
    expect(acceleratorFrom(press("KeyK", { ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+K");
    expect(acceleratorFrom(press("Digit1", { altKey: true }))).toBe("Alt+1");
  });

  it("waits for a key beside the modifiers", () => {
    expect(acceleratorFrom(press("KeyK"))).toBeNull();
    expect(acceleratorFrom(press("ControlLeft", { ctrlKey: true }))).toBeNull();
  });
});
