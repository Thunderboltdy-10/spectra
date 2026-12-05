import { describe, expect, it } from "vitest";
import { desktopCapable, finishItems, firstMessage, gainsOf, hintDue, newForYouDue, type FirstRunStatus } from "./first-run";
import { activeDayDue } from "./first-run-mount";
import { savedStepIndex } from "./setup";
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

  it("asks for the desktop app only on Windows and Mac, and done once paired", () => {
    expect(desktopCapable("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe(true);
    expect(desktopCapable("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)")).toBe(true);
    expect(desktopCapable("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)")).toBe(false);
    expect(desktopCapable("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe(false);
    const chromebook = finishItems({ status: nothing, reached: [], desktopCapable: false });
    expect(chromebook.map((item) => item.id)).toEqual(["add", "make", "island", "passport"]);
    const paired = finishItems({ status: { ...nothing, desktop: { platform: "macos", name: "Mac" } }, reached: ["first_add"], desktopCapable: true });
    expect(paired.filter((item) => item.done).map((item) => item.id)).toEqual(["add", "desktop"]);
  });

  it("gives leaders their own items, done from what they did", () => {
    const leads = { workspaceId: "w1", title: "10B Physics", sent: true, assigned: false };
    const items = finishItems({ status: { ...nothing, leads }, reached: [], desktopCapable: true });
    expect(items.slice(-2).map((item) => [item.id, item.done])).toEqual([["send", true], ["assign", false]]);
  });

  it("makes the first message from what was added", () => {
    expect(firstMessage({ school: true, leader: false, files: true, calendar: true })).toBe("What's due this week?");
    expect(firstMessage({ school: false, leader: false, files: false, calendar: true })).toBe("What do I have tomorrow?");
    expect(firstMessage({ school: true, leader: true, files: false, calendar: false, className: "10B" })).toBe("Make a quiz for 10B from my notes");
  });

  it("shows one hint at a time and gives up after three visits", () => {
    const hints = [{ command: "a" }, { command: "b", inline: true }, { command: "c" }];
    expect(hintDue(hints, [], {})?.command).toBe("a");
    expect(hintDue(hints, ["a"], {})?.command).toBe("c");
    expect(hintDue(hints, [], { a: 3 })?.command).toBe("c");
    expect(hintDue(hints, ["a", "c"], {})).toBeNull();
  });

  it("counts active on day 7 and day 28, never for older accounts", () => {
    const since = Date.parse("2026-12-01T00:00:00Z");
    expect(activeDayDue(since, since + 3 * DAY)).toBeNull();
    expect(activeDayDue(since, since + 8 * DAY)).toBe("active_day_7");
    expect(activeDayDue(since, since + 29 * DAY)).toBe("active_day_28");
    expect(activeDayDue(1, since + 8 * DAY)).toBeNull();
  });
});

describe("setup", () => {
  it("resumes an older Setup's step at the screen that now holds it", () => {
    const steps = ["welcome", "accounts", "desktop", "try"] as const;
    expect(savedStepIndex(steps, "bridge")).toBe(2);
    expect(savedStepIndex(steps, "embeds")).toBe(3);
    expect(savedStepIndex(steps, "classes")).toBe(1);
    expect(savedStepIndex(steps, "")).toBe(0);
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
