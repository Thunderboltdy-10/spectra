import { expect, it } from "vitest";
import { normalizeCodeContent } from "../code/model";
import { runtimeSourceHash } from "../code/published-build";

it("gives the page and the server the same hash whatever order the settings were typed in", async () => {
  const saved = normalizeCodeContent({ runtime: "browser", files: [{ id: "a", path: "index.html", source: "<h1>Hi</h1>" }], visualisation: { enabled: true, description: "A chart" } });
  // As the page holds it: a title typed last is last.
  const typed = structuredClone(saved);
  typed.visualisation.title = "Sales";
  typed.accessibility = { title: "Sales", description: "A line that goes up" };
  // As Convex gives it back: keys in the order of the alphabet.
  const synced = normalizeCodeContent({ ...typed, accessibility: { description: "A line that goes up", title: "Sales" } });
  expect(Object.keys(typed.visualisation)).not.toEqual(Object.keys(synced.visualisation));
  expect(await runtimeSourceHash(typed)).toBe(await runtimeSourceHash(synced));
  expect(await runtimeSourceHash(typed)).not.toBe(await runtimeSourceHash(saved));
});
