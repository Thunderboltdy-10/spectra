import { describe, expect, it } from "vitest";
import { currentStartPageScript, startPageScript } from "./bundle-start-page.mjs";

describe("desktop start page", () => {
  it("draws the prism the app draws today (npm run start-page:bundle)", () => {
    expect(currentStartPageScript()).toBe(startPageScript());
  });
});
