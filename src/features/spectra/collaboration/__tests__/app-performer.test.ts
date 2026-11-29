// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  toast: vi.fn(),
  present: vi.fn(() => vi.fn()),
  touch: vi.fn(),
  command: vi.fn(),
  motion: { reduced: false, disabled: false },
  following: false,
}));

vi.mock("@/components/ui/toast", () => ({ toast: calls.toast }));
vi.mock("../app-choreography-host", () => ({ presentAppControl: calls.present }));
vi.mock("../follow-ai", () => ({ isFollowingAi: () => calls.following }));
vi.mock("../../motion/motion-level", () => ({ getSpectraMotionSnapshot: () => calls.motion }));
vi.mock("../ai-touch", () => ({
  touchOnScreen: calls.touch,
  // jsdom has no layout: an element is "on screen" unless marked hidden.
  visibleBox: (element: HTMLElement) => (element.hidden ? null : { left: 0, top: 0, right: 10, bottom: 10 }),
}));
vi.mock("../../events", () => ({ spectraBus: { command: calls.command } }));

import { __resetAppPerformer, performOnPage, PERFORM_STEP_MS } from "../app-performer";

function at(path: string) {
  window.history.replaceState(null, "", path);
}

function place(html: string) {
  document.body.innerHTML = html;
}

describe("the app performer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetAppPerformer();
    calls.toast.mockClear();
    calls.present.mockClear();
    calls.touch.mockClear();
    calls.command.mockClear();
    calls.motion = { reduced: false, disabled: false };
    calls.following = false;
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("works the changed row on its page for one step", () => {
    at("/library");
    place(`<div data-spectra-object="artifact:a1">Essay</div>`);
    const release = vi.fn();
    calls.present.mockReturnValueOnce(release);
    performOnPage({ actorId: "run1", route: "library", target: "a1", command: "library.organize", note: "Moved Essay" });
    const [actor, , element] = calls.present.mock.calls[0] as unknown as [string, string, HTMLElement];
    expect(actor).toBe("run1");
    expect(element.dataset.spectraObject).toBe("artifact:a1");
    expect(calls.toast).not.toHaveBeenCalled();
    vi.advanceTimersByTime(PERFORM_STEP_MS);
    expect(release).toHaveBeenCalledOnce();
  });

  it("presses the placed control when there is no row", () => {
    at("/calendar");
    place(`<button data-spectra-target="calendar.add_event">Add</button>`);
    performOnPage({ route: "calendar", command: "calendar.add_event", note: "Added Maths revision" });
    const element = (calls.present.mock.calls[0] as unknown as [string, string, HTMLElement])[2];
    expect(element.dataset.spectraTarget).toBe("calendar.add_event");
  });

  it("never moves the person: elsewhere it offers a chip with Show", () => {
    at("/calendar");
    performOnPage({ actorId: "run1", route: "library", target: "a1", note: "Moved Essay" });
    expect(calls.present).not.toHaveBeenCalled();
    const [title, options] = calls.toast.mock.calls[0] as [string, { description: string; action: { label: string; onClick: () => void } }];
    expect(title).toBe("Spectra is working in Library");
    expect(options.description).toBe("Moved Essay");
    expect(options.action.label).toBe("Show");
    options.action.onClick();
    expect(calls.command).toHaveBeenCalledWith("navigation.show", { route: "library", intent: "explicit", target: "a1" });
  });

  it("under reduced motion marks the place and captions it, without travel", () => {
    calls.motion = { reduced: true, disabled: false };
    at("/library");
    place(`<div data-spectra-object="artifact:a1">Essay</div>`);
    performOnPage({ route: "library", target: "a1", note: "Moved Essay" });
    expect(calls.present).not.toHaveBeenCalled();
    expect(calls.touch).toHaveBeenCalledWith("a1");
    expect(calls.toast).toHaveBeenCalledWith("Moved Essay", expect.objectContaining({ duration: expect.any(Number) }));
  });

  it("reads a burst of changes as one caption", () => {
    at("/library");
    place(`<div data-spectra-object="artifact:a1">A</div><div data-spectra-object="artifact:a2">B</div><div data-spectra-object="artifact:a3">C</div>`);
    performOnPage({ actorId: "run1", route: "library", target: "a1", note: "Moved A" });
    performOnPage({ actorId: "run1", route: "library", target: "a2", note: "Moved B" });
    performOnPage({ actorId: "run1", route: "library", target: "a3", note: "Moved C" });
    const titles = calls.toast.mock.calls.map((call) => call[0]);
    expect(titles.at(-1)).toBe("3 changes in Library");
    // One caption, replaced in place.
    expect(new Set(calls.toast.mock.calls.map((call) => (call[1] as { id: string }).id)).size).toBe(1);
  });

  it("goes to the section when the control is folded away", () => {
    at("/calendar");
    place(`<article data-spectra-section="grid"><button hidden data-spectra-target="calendar.add_event">Add</button></article>`);
    performOnPage({ route: "calendar", command: "calendar.add_event", note: "Added Maths revision" });
    const element = (calls.present.mock.calls[0] as unknown as [string, string, HTMLElement])[2];
    expect(element.dataset.spectraSection).toBe("grid");
    expect(calls.toast).toHaveBeenCalledWith("Added Maths revision", expect.anything());
  });

  it("stands aside while the person follows Spectra", () => {
    calls.following = true;
    at("/calendar");
    performOnPage({ route: "library", note: "Moved Essay" });
    expect(calls.toast).not.toHaveBeenCalled();
    expect(calls.present).not.toHaveBeenCalled();
  });
});
