import { describe, expect, it } from "vitest";
import { environmentNews, toldOf } from "../told";

const first = [
  "# Environment",
  "",
  "Now: Monday 10:00 (Europe/Madrid)",
  "User: Ana, student",
  'Open: document "Cells" (id a1)',
  "You are working as Marker, one of Spectra's own agents, in this conversation. Its instructions add to the rules above:",
  "Mark kindly.",
].join("\n");

describe("what a kept conversation is told of the environment", () => {
  it("says everything the first time", () => {
    expect(environmentNews(first, undefined)).toBe(first);
    expect(environmentNews(first, [])).toBe(first);
  });

  it("then says only the time and what is different", () => {
    const later = first.replace("10:00", "10:05").replace('"Cells" (id a1)', '"Leaves" (id a2)');
    const news = environmentNews(later, toldOf(first));
    expect(news).toContain("Now: Monday 10:05");
    expect(news).toContain('Open: document "Leaves"');
    expect(news).not.toContain("User: Ana");
    expect(news).not.toContain("No longer");
  });

  it("says what is no longer so", () => {
    const later = "Now: Monday 10:09 (Europe/Madrid)\nUser: Ana, student";
    const news = environmentNews(later, toldOf(first));
    expect(news).toContain("No longer so: Open");
    expect(news).toContain("you are Spectra again");
  });

  it("keeps the marks short", () => {
    expect(toldOf(first).every((entry) => entry.length < 50)).toBe(true);
    expect(toldOf(first).some((entry) => entry.startsWith("Now"))).toBe(false);
  });
});
