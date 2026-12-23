// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  data: {} as Record<string, unknown>,
  calls: {} as Record<string, ReturnType<typeof vi.fn>>,
  push: vi.fn(),
  side: vi.fn(() => true),
}));

const mutation = (name: string) => (mocks.calls[name] ??= vi.fn(async () => null));

vi.mock("convex/react", () => ({
  useQuery: (reference: Parameters<typeof getFunctionName>[0]) => mocks.data[getFunctionName(reference)],
  useMutation: (reference: Parameters<typeof getFunctionName>[0]) => mutation(getFunctionName(reference)),
  useConvexAuth: () => ({ isAuthenticated: true }),
  useConvex: () => ({ query: async (reference: Parameters<typeof getFunctionName>[0]) => mocks.data[getFunctionName(reference)] }),
}));
vi.mock("@/features/spectra/data/use-kept-query", () => ({
  useQuery: (reference: Parameters<typeof getFunctionName>[0]) => mocks.data[getFunctionName(reference)],
}));
vi.mock("../use-class-book", () => ({
  useClassBook: () => ({ of: (_id: unknown, name: string | null) => ({ name: name ?? "School", ink: "var(--hue-blue)" }) }),
  inkStyle: () => ({}),
}));
vi.mock("@/features/spectra/hooks/use-spectra-router", () => ({ useSpectraRouter: () => ({ push: mocks.push }) }));
vi.mock("../../components/side-open", () => ({ openWorkInSide: mocks.side }));
vi.mock("next/navigation", () => ({ usePathname: () => "/school" }));

import { SchoolTaskBody } from "../school-task-card";
import { prepareConversation } from "../../components/conversation-part";
import { SchoolTaskCardHost, prepareSchoolTask } from "../school-task-host";
import { openSchoolTask } from "../open-school-task";

beforeAll(async () => void (await Promise.all([prepareSchoolTask(), prepareConversation()])));

const task = (over: Record<string, unknown> = {}) => ({
  title: "Enzymes lab",
  className: "Biology HL",
  providerClassId: "bio",
  past: false,
  dueAt: Date.now() + 3 * 86_400_000,
  taskType: null,
  status: null,
  term: null,
  provenanceUrl: "https://school.example.test/tasks/1",
  brief: "<p>Write up the method.</p>",
  grade: null,
  resources: [],
  submission: null,
  portalOrigin: null,
  done: false,
  notes: "",
  keepsOwn: true,
  linked: [],
  planId: null,
  ...over,
});

beforeEach(() => {
  mocks.calls = {};
  mocks.side.mockClear();
  mocks.data = { "school:taskItem": task() };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("A school task's card", () => {
  it("shows what the school asked beside what is the student's own", () => {
    render(<SchoolTaskBody recordId="r1" />);
    expect(screen.getByRole("heading", { name: "Enzymes lab" })).toBeTruthy();
    expect(screen.getByText("Biology HL")).toBeTruthy();
    expect(screen.getByText("In 3 days")).toBeTruthy();
    expect(screen.getByRole("region", { name: "What your teacher asked" }).textContent).toContain("Write up the method.");
    expect(screen.getByRole("button", { name: "Make a plan for this" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open in ManageBac" })).toBeTruthy();
  });

  it("ticks off at once and saves it", async () => {
    render(<SchoolTaskBody recordId="r1" />);
    const check = screen.getByRole("checkbox", { name: "Mark as done" });
    fireEvent.click(check);
    expect(check.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Done")).toBeTruthy();
    await waitFor(() => expect(mocks.calls["school:setTaskDone"]).toHaveBeenCalledWith({ recordId: "r1", done: true }));
  });

  it("undoes the tick when it doesn't save", async () => {
    mutation("school:setTaskDone").mockRejectedValueOnce(new Error("offline"));
    render(<SchoolTaskBody recordId="r1" />);
    const check = screen.getByRole("checkbox", { name: "Mark as done" });
    fireEvent.click(check);
    await waitFor(() => expect(check.getAttribute("aria-checked")).toBe("false"));
  });

  it("saves notes once the student pauses", async () => {
    vi.useFakeTimers();
    render(<SchoolTaskBody recordId="r1" />);
    fireEvent.change(screen.getByPlaceholderText("Anything to remember for this"), { target: { value: "Ask about the graph" } });
    expect(mocks.calls["school:setTaskNotes"]).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(800);
    });
    expect(mocks.calls["school:setTaskNotes"]).toHaveBeenCalledWith({ recordId: "r1", notes: "Ask about the graph" });
  });

  it("makes a plan when asked, and opens it beside the page", async () => {
    mutation("school:makeTaskPlan").mockResolvedValueOnce("plan-1");
    render(<SchoolTaskBody recordId="r1" />);
    fireEvent.click(screen.getByRole("button", { name: "Make a plan for this" }));
    await waitFor(() => expect(mocks.side).toHaveBeenCalledWith("plan-1"));
  });

  it("lists the student's work for it, and hides the plan button once there is a plan", () => {
    mocks.data["school:taskItem"] = task({ planId: "plan-1", linked: [{ id: "plan-1", title: "Your plan for Enzymes lab", typeKey: "planner_task", plan: true }] });
    render(<SchoolTaskBody recordId="r1" />);
    fireEvent.click(screen.getByRole("button", { name: /Your plan for Enzymes lab/ }));
    expect(mocks.side).toHaveBeenCalledWith("plan-1");
    expect(screen.queryByRole("button", { name: "Make a plan for this" })).toBeNull();
  });

  it("says when the task has gone from ManageBac", () => {
    mocks.data["school:taskItem"] = null;
    render(<SchoolTaskBody recordId="r1" />);
    expect(screen.getByText(/isn't in your School data any more/)).toBeTruthy();
  });

  it("opens from anywhere as a card, and Escape puts it away", async () => {
    render(<SchoolTaskCardHost />);
    let taken = false;
    act(() => {
      taken = openSchoolTask("r1");
    });
    expect(taken).toBe(true);
    expect(await screen.findByRole("dialog", { name: "Task" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Task" })).toBeNull());
  });
});
