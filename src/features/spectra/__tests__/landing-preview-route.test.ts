import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("Landing preview for signed-in users", () => {
  it("keeps / as product home redirect and /landing as previewable shell", () => {
    const home = readFileSync(resolve(__dirname, "../../../app/page.tsx"), "utf8");
    const landing = readFileSync(
      resolve(__dirname, "../../../app/landing/page.tsx"),
      "utf8",
    );
    expect(home).toContain('<SignedInContinue to="/workspace" keepQuery />');
    expect(home).toContain("<WorkLanding />");
    expect(landing).toContain("<WorkLanding />");
    expect(landing).not.toContain('redirect("/")');
  });

  it("keeps the first landing page only among the labs, which production doesn't serve", () => {
    const read = (path: string) => readFileSync(resolve(__dirname, "../../../app", path), "utf8");
    expect(read("dev/landing/page.tsx")).toContain("<LandingClient />");
    expect(read("dev/layout.tsx")).toContain('if (process.env.NODE_ENV === "production") notFound();');
  });
});
