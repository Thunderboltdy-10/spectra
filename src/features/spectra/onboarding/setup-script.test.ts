import { describe, expect, it } from "vitest";
import { DESKTOP_COMING, DESKTOP_ON, PICTURE, SETUP_PLACES, namesOf, resumeStep, setupOptions, setupReplies, setupSays, setupSteps, type SetupContext, type SetupStepId } from "./setup-script";

const context = (over: Partial<SetupContext> = {}): SetupContext => ({ name: "Ada", school: true, phone: false, desktop: true, onlineOnly: false, computer: "computer", answers: {}, ...over });
const on = { value: DESKTOP_ON, label: "It's on" };

describe("setup's steps", () => {
  it("goes from the island to the things in it, and asks for the desktop app before the accounts", () => {
    expect(setupSteps(context())).toEqual(["hello", "island", "brief", "library", "work", "ai", "desktop", "accounts", "add", "finish"]);
  });
  it("asks where work is kept only once there is a computer to keep it on, or one on its way", () => {
    expect(setupSteps(context({ answers: { desktop: on } }))).toContain("storage");
    expect(setupSteps(context({ answers: { desktop: { value: DESKTOP_COMING, label: "" } } })).at(-2)).toBe("storage");
    expect(setupSteps(context({ answers: { desktop: { value: "", label: "Not now" } } }))).not.toContain("storage");
  });
  it("leaves out what this device can't do", () => {
    expect(setupSteps(context({ desktop: false }))).not.toContain("desktop");
    expect(setupSteps(context({ phone: true, desktop: false }))).not.toContain("add");
  });
  it("asks someone set up already only what the desktop app brings", () => {
    const steps = setupSteps({ ...context(), flow: "desktop" });
    expect(steps).toEqual(["computer", "folders", "plans", "storage", "ready"]);
    expect(resumeStep(steps, "")).toBe("computer");
    for (const id of steps.filter((step) => SETUP_PLACES[step])) expect(setupSays(id, context({ answers: { desktop: on } })).length, id).toBeGreaterThan(20);
  });
  it("carries on from a step an older Setup saved", () => {
    const steps = setupSteps(context());
    expect(resumeStep(steps, "look")).toBe("island");
    expect(resumeStep(steps, "storage")).toBe("finish");
    expect(resumeStep(steps, "never heard of it")).toBe("hello");
  });
});

describe("what setup says", () => {
  const beside = setupSteps(context({ answers: { desktop: on } })).filter((id) => SETUP_PLACES[id]);
  it("says something at every step that stands beside the app", () => {
    for (const id of beside) expect(setupSays(id, context({ answers: { desktop: on } })).length, id).toBeGreaterThan(20);
  });
  it("shows what a workspace and a work are, once each", () => {
    for (const id of ["library", "work"] as SetupStepId[]) expect(setupSays(id, context()).split(PICTURE)).toHaveLength(2);
  });
  it("talks about ManageBac only to someone whose school has it", () => {
    expect(setupSays("library", context())).toContain("ManageBac");
    expect(setupSays("library", context({ school: false }))).not.toContain("ManageBac");
  });
  it("waits for the desktop app before it asks where work is kept", () => {
    expect(setupSays("storage", context({ answers: { desktop: { value: DESKTOP_COMING, label: "" } } }))).toContain("on its way");
    expect(setupSays("storage", context({ answers: { desktop: on } }))).toContain("Where should I keep it?");
  });
  it("recommends a daily backup", () => {
    expect(setupOptions("storage")!.find((option) => option.recommended)?.value).toBe("device_backup");
  });
  it("says nothing back where the next step says enough", () => {
    expect(setupReplies("work", "ok", context())).toBeNull();
    expect(setupReplies("ai", "", context())).toBeNull();
    expect(setupReplies("ai", "ChatGPT:brought", context())!.text).toContain("reading it");
  });
});

it("reads names as they were typed, each once", () => {
  expect(namesOf(" Economics, biology;Biology\n  Model  UN ")).toEqual(["Economics", "biology", "Model UN"]);
});
