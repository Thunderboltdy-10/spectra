// @vitest-environment jsdom
import { expect, it } from "vitest";
import { whyAway } from "../away-project";
import { lastWords } from "../use-code";

it("says what was last said without the marks it was written with", () => {
  expect(lastWords("## Done The head is `#f97316`, in **orange**. See [game.js](game.js).")).toBe("Done The head is #f97316, in orange. See game.js.");
  expect(lastWords("3 * 4 snake_case_name")).toBe("3 * 4 snake_case_name");
  expect(lastWords("")).toBeNull();
  expect(lastWords(undefined)).toBeNull();
});

it("says why a project's computer can't be reached, and what brings it back", () => {
  expect(whyAway("gone", "Studio PC")).toBe("Studio PC isn’t connected to your account any more. Connect it again there to work with this project’s files.");
  expect(whyAway("off", "Studio PC")).toBe("Studio PC is off, or Spectra isn’t open on it. Files, terminal and app come back with it.");
  expect(whyAway("old", "Studio PC")).not.toContain("come back with it");
  expect(whyAway(null, "Studio PC")).toBeNull();
});
