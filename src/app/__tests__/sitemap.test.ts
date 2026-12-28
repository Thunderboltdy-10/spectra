import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import sitemap from "../sitemap";

it("lists only pages that exist, can be indexed and name themselves", () => {
  for (const { url } of sitemap()) {
    const { pathname } = new URL(url);
    const file = `src/app${pathname === "/" ? "" : pathname}/page.tsx`;
    expect(existsSync(file), file).toBe(true);
    const page = readFileSync(file, "utf8");
    expect(page, file).toContain(url);
    expect(page, file).not.toContain("index: false");
  }
});
