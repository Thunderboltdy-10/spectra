import { describe, expect, it } from "vitest";
import { turnIn } from "../play";

const line = (...pages: string[]) => pages.map((page) => ({ page }));

describe("the order Spectra's cursor shows its work in", () => {
  it("goes last when nothing on its page is still to be shown", () => {
    expect(turnIn([], "calendar")).toBe(0);
    expect(turnIn(line("calendar", "calendar-tasks"), "settings")).toBe(2);
  });

  it("stays with what else is to be shown on the same page, so the page is not left and come back to", () => {
    expect(turnIn(line("calendar", "calendar", "calendar-tasks", "settings"), "calendar")).toBe(2);
    // The one being shown now is never put behind.
    expect(turnIn(line("calendar", "settings"), "calendar")).toBe(1);
  });
});
