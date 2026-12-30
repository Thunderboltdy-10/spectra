import { describe, expect, it } from "vitest";
import type { Gathering } from "./setup-finish";
import { homeLines } from "./setup-lines";
import { DESKTOP_ON, NO_BRIEF, clockLabel, type SetupAnswers } from "./setup-script";

const none: Gathering = { school: "none", memory: "none", look: "here", brief: "none" };
const words = (answers: SetupAnswers, gathering = none, accounts: Parameters<typeof homeLines>[2] = []) => homeLines(answers, gathering, accounts).map((line) => line.words);
const library = (names: string[]) => ({ library: { value: "classes", label: "", names } });

describe("what getting Home ready says", () => {
  it("names only what this person chose", () => {
    expect(
      words(
        { ...library(["Physics", "Economics"]), brief: { value: "07:00", label: "" }, ai: { value: "ChatGPT:brought", label: "" }, desktop: { value: DESKTOP_ON, label: "" }, storage: { value: "device_backup", label: "" } },
        { ...none, school: "coming", memory: "coming", brief: "coming" },
        [{ provider: "google", calendar: true }, { provider: "notion", calendar: false }],
      ),
    ).toEqual([
      "Setting up Physics",
      "Setting up Economics",
      "Adding your Google calendar",
      "Connecting Notion",
      "Connecting this computer",
      "Keeping your work on this computer",
      `Setting your morning brief for ${clockLabel("07:00")}`,
      "Bringing in your tasks from ManageBac",
      "Remembering what ChatGPT told me",
      "Looking for what to start with",
      "Writing your first brief",
    ]);
  });
  it("promises nothing to someone who skipped it all", () => {
    expect(words({ library: { value: "", label: "Not now" }, brief: { value: NO_BRIEF, label: "" }, ai: { value: "", label: "" }, accounts: { value: "", label: "" }, desktop: { value: "", label: "" }, storage: { value: "later", label: "" } })).toEqual(["Looking for what to start with"]);
  });
  it("counts the rest of a long list, and never says one more", () => {
    expect(words(library(["A", "B", "C", "D"])).filter((line) => line.startsWith("Setting up"))).toHaveLength(4);
    expect(words(library(["A", "B", "C", "D", "E", "F"]))).toContain("Setting up 3 more");
  });
  it("says what is still going on, so its line waits", () => {
    expect(homeLines({}, { ...none, look: "coming" }, [])).toEqual([{ key: "look", words: "Looking for what to start with", coming: true }]);
  });
});
