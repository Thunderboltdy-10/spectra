import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetLines, clearLine, forgetCall, isShowing, pageNow, takeTurn, turnIn } from "../line";

const line = (...pages: string[]) => pages.map((page) => ({ page }));

describe("the order Spectra shows its work in", () => {
  it("goes last when nothing on its page is still to be shown", () => {
    expect(turnIn([], "calendar")).toBe(0);
    expect(turnIn(line("calendar", "calendar-tasks"), "settings")).toBe(2);
  });

  it("stays with what else is to be shown on the same page, so the page is not left and come back to", () => {
    expect(turnIn(line("calendar", "calendar", "calendar-tasks", "settings"), "calendar")).toBe(2);
    // The one being shown now is never put behind.
    expect(turnIn(line("calendar", "settings"), "calendar")).toBe(1);
  });
});

describe("one thing at a time", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    __resetLines();
    vi.useRealTimers();
  });

  const doing = (did: string[], name: string, ms = 100) => () => {
    did.push(name);
    return new Promise<void>((resolve) => setTimeout(resolve, ms));
  };

  it("starts at once, and what comes next waits for it", async () => {
    const did: string[] = [];
    takeTurn("run", { page: "library", run: doing(did, "folder") });
    takeTurn("run", { page: "calendar", run: doing(did, "event") });
    expect(did).toEqual(["folder"]);
    expect(pageNow("run")).toBe("library");
    await vi.advanceTimersByTimeAsync(110);
    expect(did).toEqual(["folder", "event"]);
    await vi.advanceTimersByTimeAsync(110);
    expect(isShowing("run")).toBe(false);
  });

  it("shows the same thing once, also when it is tried again", async () => {
    const did: string[] = [];
    takeTurn("run", { page: "library", key: "make|Guide", run: doing(did, "make") });
    takeTurn("run", { page: "library", key: "make|Guide", run: doing(did, "make again") });
    await vi.advanceTimersByTimeAsync(500);
    takeTurn("run", { page: "library", key: "make|Guide", run: doing(did, "make later") });
    expect(did).toEqual(["make"]);
  });

  it("leaves out a call that failed before its turn", async () => {
    const did: string[] = [];
    takeTurn("run", { page: "library", call: "a", run: doing(did, "a") });
    takeTurn("run", { page: "calendar", call: "b", run: doing(did, "b") });
    takeTurn("run", { page: "settings", call: "c", run: doing(did, "c") });
    forgetCall("run", "b");
    await vi.advanceTimersByTimeAsync(500);
    expect(did).toEqual(["a", "c"]);
  });

  it("goes on when something takes too long, and tells it so", async () => {
    const did: string[] = [];
    let over = () => false;
    takeTurn("run", { page: "library", limitMs: 200, run: (turn) => { over = turn.over; return new Promise(() => undefined); } });
    takeTurn("run", { page: "calendar", run: doing(did, "next") });
    await vi.advanceTimersByTimeAsync(210);
    expect(over()).toBe(true);
    expect(did).toEqual(["next"]);
  });

  it("stops at once when the person takes the page back, and leaves nothing half done", async () => {
    const did: string[] = [];
    const left = vi.fn();
    takeTurn("run", { page: "library", run: doing(did, "now") });
    takeTurn("run", { page: "calendar", run: doing(did, "next"), dropped: left });
    clearLine("run");
    expect(left).toHaveBeenCalledOnce();
    expect(isShowing("run")).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(did).toEqual(["now"]);
  });
});
