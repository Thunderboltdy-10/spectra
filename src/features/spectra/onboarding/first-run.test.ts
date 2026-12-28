import { describe, expect, it } from "vitest";
import { gainsOf, newForYouDue, type FirstRunStatus } from "./first-run";
import { activeDayDue } from "./first-run-mount";
import { passportBody, passportTitle } from "../../../../shared/passport/prompts";

const nothing: FirstRunStatus = { desktop: null, providers: {}, school: false, shared: false, leads: null };
const DAY = 86_400_000;

describe("first run rules", () => {
  it("lists only what was gained, and only cards not yet put away", () => {
    const status: FirstRunStatus = { ...nothing, desktop: { platform: "windows", name: "Ana's PC" }, providers: { google: "c1" }, school: true };
    expect(gainsOf(status)).toEqual(["desktop", "google", "school"]);
    expect(newForYouDue(status, ["desktop"]).map((card) => card.gain)).toEqual(["google", "school"]);
    expect(newForYouDue(null, [])).toEqual([]);
  });

  it("counts active on day 7 and day 28, never for older accounts", () => {
    const since = Date.parse("2026-12-01T00:00:00Z");
    expect(activeDayDue(since, since + 3 * DAY)).toBeNull();
    expect(activeDayDue(since, since + 8 * DAY)).toBe("active_day_7");
    expect(activeDayDue(since, since + 29 * DAY)).toBe("active_day_28");
    expect(activeDayDue(1, since + 8 * DAY)).toBeNull();
  });
});

describe("passport paste", () => {
  it("keeps the passport and drops the code block around it", () => {
    const pasted = "Sure! Here it is:\n```text\nSPECTRA PASSPORT v1\nApp: Claude\nKind: project\nTitle: MIT essay\n\n## What this is\nDraft two.\n\nEND OF PASSPORT\n```\nAnything else?";
    const body = passportBody(pasted);
    expect(body.startsWith("SPECTRA PASSPORT v1")).toBe(true);
    expect(body.endsWith("END OF PASSPORT")).toBe(true);
    expect(passportTitle(body)).toBe("MIT essay");
    expect(passportBody("```\n## About me\nAna\n```")).toBe("## About me\nAna");
  });
});
