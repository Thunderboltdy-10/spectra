import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_PAGES, palettePages } from "../app-map";
import { SETTING_ROWS } from "../settings/settings-sections";
import { FIND_PLACES, findPlace, matchedRange, nameScore, placeScore, placesFor } from "../find/find-places";

const member = { schoolAdmin: false, operator: false };
const best = (query: string, person = member) =>
  placesFor(person)
    .map((place) => ({ place, score: placeScore(place, query) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)[0]?.place;

describe("Ctrl+K places", () => {
  it("lists every page the palette opens, except those that stand for one thing", () => {
    const hrefs = new Set(FIND_PLACES.map((place) => place.id));
    // "A workspace" is found by its name, as a thing in the Library.
    for (const page of palettePages().filter((entry) => !/^An? [a-z]/.test(entry.title))) expect(hrefs.has(page.id), page.id).toBe(true);
  });

  it("lists every sub-page with its own address", () => {
    for (const page of APP_PAGES) {
      if (!page.parent || page.audience === "public" || page.route.includes("[") || /^An? [a-z]/.test(page.title)) continue;
      expect(findPlace(page.id), page.id).toBeTruthy();
    }
  });

  it("lists every setting, opened at its row", () => {
    for (const row of SETTING_ROWS) {
      const place = findPlace(`setting:${row.label}`);
      expect(place?.href).toBe(`/settings/${row.section}?setting=${encodeURIComponent(row.label)}`);
    }
  });

  it("names only settings the Settings page shows", () => {
    const root = "src/features/spectra/settings";
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".tsx"));
    // The permission rows have their words where the AI reads them too.
    const pages = [...files.map((file) => join(root, file)), "shared/permissions.ts"].map((file) => readFileSync(file, "utf8")).join(" ");
    for (const row of SETTING_ROWS) expect(pages.includes(row.label) || pages.includes(row.label.replace("'", "’")), row.label).toBe(true);
  });

  it("finds places by the words people use", () => {
    expect(best("bin")?.id).toBe("library#trash");
    expect(best("dark mode")?.id).toBe("setting:Theme");
    expect(best("autocorrect")?.id).toBe("setting:Correct spelling");
    expect(best("settings")?.id).toBe("settings");
  });

  it("keeps admin pages to the people who hold them", () => {
    const adminOnly = FIND_PLACES.filter((place) => !place.roles.includes("member"));
    for (const place of adminOnly) expect(placesFor(member).includes(place)).toBe(false);
    const everything = placesFor({ schoolAdmin: true, operator: true });
    for (const place of adminOnly) expect(everything.includes(place)).toBe(true);
  });

  it("ranks the whole name over its start, its start over a word, a word over inside", () => {
    expect(nameScore("Library", "library")).toBe(100);
    expect(nameScore("Library", "lib")).toBeGreaterThan(nameScore("My library", "lib"));
    expect(nameScore("My library", "lib")).toBeGreaterThan(nameScore("Calibrate", "lib"));
    expect(nameScore("Correct spelling", "cs")).toBeGreaterThan(0);
    expect(nameScore("Theme", "xyz")).toBe(0);
    expect(nameScore("Café notes", "cafe")).toBeGreaterThan(0);
  });

  it("marks where the typed letters are", () => {
    expect(matchedRange("Correct spelling", "spell")).toEqual([8, 13]);
    expect(matchedRange("Theme", "dark")).toBeNull();
  });
});
