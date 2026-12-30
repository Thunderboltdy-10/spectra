import { expect, it } from "vitest";
import { updateLine, updateWord } from "../program-update";
import type { ProgramUpdate } from "../use-agent-runtime";

const update = (over: Partial<ProgramUpdate>) => ({ is: "current", version: "0.179.0", newest: "0.180.0", can: true, ...over }) as ProgramUpdate;

it("says the version, the newest, and why an update didn't work", () => {
  expect(updateLine(update({}))).toBe("Version 0.179.0");
  expect(updateLine(update({ is: "behind" }))).toContain("0.180.0 is out");
  expect(updateLine(update({ is: "waiting" }))).toContain("as soon as its work is done");
  expect(updateLine(update({ is: "failed", why: "There isn't enough room on the disk." }))).toBe("Version 0.179.0. The update to 0.180.0 didn't work. There isn't enough room on the disk.");
});

it("asks for a press only where one helps", () => {
  expect(updateWord(update({ is: "behind" }))?.word).toBe("Update");
  expect(updateWord(update({ is: "failed" }))?.word).toBe("Update");
  expect(updateWord(update({ is: "updating", can: false }))?.word).toBe("Updating…");
  // A development build that may change nothing, an older app, and one that is current.
  for (const none of [update({ is: "behind", can: false }), undefined, update({})]) expect(updateWord(none)).toBeUndefined();
});
