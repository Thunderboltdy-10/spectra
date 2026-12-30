// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ScheduleForm } from "../schedule-form";
import { scheduleFailure, stateWords, type ScheduleLine } from "../use-schedules";
import { resolveHomeSections } from "../../today/home-view";

/* Making a schedule, what its line says, and where Home puts the section. */

const remote = vi.hoisted(() => ({ make: vi.fn(), change: vi.fn(), has: { mail: false, school: true, projects: ["orbit", "notes"] } as unknown }));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useQuery: (_query: unknown, args: unknown) => (args === "skip" ? undefined : remote.has),
  useMutation: (reference: never) => (getFunctionName(reference) === "schedules:make" ? remote.make : remote.change),
}));

beforeEach(() => {
  remote.make.mockReset().mockResolvedValue({ name: "Plan my week", nextAt: Date.now() + 86_400_000 });
  remote.change.mockReset().mockResolvedValue({ name: "Plan my week" });
});
afterEach(cleanup);

const what = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: /what/i });
const save = () => screen.getByRole<HTMLButtonElement>("button", { name: "Save" });

it("offers only the ready-made ones that can work, and makes the one that is chosen", async () => {
  const onClose = vi.fn();
  render(<ScheduleForm draft={{ words: "", when: null }} onClose={onClose} />);
  expect(screen.queryByText("Sort my email")).toBeNull();
  expect(screen.getByText("What's new on ManageBac")).toBeTruthy();
  expect(save().disabled).toBe(true);
  fireEvent.click(screen.getByText("Plan my week"));
  expect(what().value).toMatch(/week/i);
  fireEvent.click(save());
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(remote.make.mock.calls[0]![0]).toMatchObject({ name: "Plan my week", when: { every: "week", days: [6], time: "17:00" } });
});

it("waits for the project before a code check can be saved", () => {
  render(<ScheduleForm draft={{ words: "", when: null }} onClose={() => {}} />);
  fireEvent.click(screen.getByText("Check a code project"));
  expect(save().disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "orbit" }));
  expect(what().value).toContain("“orbit”");
  expect(save().disabled).toBe(false);
});

it("opens filled in from a step, without the ready-made ones, and says what the server said when it is refused", async () => {
  remote.make.mockRejectedValue(new Error("Uncaught Error: SCHEDULES_FULL: You have 5 schedules, which is the most there can be. Delete one to make room.\n    at handler"));
  const onClose = vi.fn();
  render(<ScheduleForm draft={{ words: "Find news about whales", when: { every: "week", days: [0], time: "08:00" } }} onClose={onClose} />);
  expect(what().value).toBe("Find news about whales");
  expect(screen.queryByText("Plan my week")).toBeNull();
  fireEvent.click(save());
  await waitFor(() => expect(remote.make).toHaveBeenCalled());
  await waitFor(() => expect(save().disabled).toBe(false));
  expect(onClose).not.toHaveBeenCalled();
  expect(scheduleFailure(await remote.make().catch((error: unknown) => error), "")).toBe("You have 5 schedules, which is the most there can be. Delete one to make room.");
});

it("says in one line how it stands", () => {
  const now = Date.now();
  const line = (over: Partial<ScheduleLine>) => stateWords({ id: "s", name: "News", words: "News", when: { every: "day", time: "08:00" }, state: "on", ...over } as unknown as ScheduleLine, now);
  expect(line({ running: true, lastAt: now })).toBe("Running now");
  expect(line({ againAt: now + 60_000, lastAt: now, lastEnd: "failed" })).toMatch(/^Trying again /);
  expect(line({ lastAt: now - 1, lastEnd: "nothing" })).toMatch(/^Nothing new, /);
  expect(line({ lastAt: now - 1, lastEnd: "failed" })).toMatch(/^Couldn't finish, /);
  expect(line({ nextAt: now + 60_000 })).toMatch(/^First /);
  expect(line({ state: "paused" })).toBe("Paused");
});

it("comes to an arranged Home in its place, and leaves an empty Home empty", () => {
  const arranged = resolveHomeSections([{ id: "week", shown: true }, { id: "shortcuts", shown: true }, { id: "works", shown: true }]);
  expect(arranged.map(({ id }) => id).indexOf("schedules")).toBe(arranged.map(({ id }) => id).indexOf("shortcuts") + 1);
  expect(arranged.find(({ id }) => id === "schedules")!.shown).toBe(true);
  const empty = resolveHomeSections(["brief", "week", "continue", "shortcuts", "works", "threads"].map((id) => ({ id, shown: false })));
  expect(empty.some(({ shown }) => shown)).toBe(false);
});
