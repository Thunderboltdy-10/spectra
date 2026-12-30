// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runs = vi.hoisted(() => ({ tabs: [] as Array<Record<string, unknown>> }));
vi.mock("@/components/spectra-prism-optic", () => ({ PrismLoader: () => null }));
vi.mock("@/features/spectra/island/run-tabs", () => ({ useRunTabs: () => runs.tabs, isWorkingRunStatus: (status: string) => status === "running", isAskingRunStatus: (status: string) => status === "awaiting_input" }));
vi.mock("@/features/spectra/island/seen", () => ({ useSeenRuns: () => [new Set()] }));
vi.mock("@/features/spectra/island/engine", () => ({ useIslandExchange: () => null }));
vi.mock("@/features/spectra/data/thread-cache", () => ({ prefetchOnRest: () => undefined, cancelPrefetchOnRest: () => undefined }));

import { sideFits, SideButton, WithProjects } from "../project-rail";
import type { CodeCard } from "../use-code";

const card = (artifactId: string, more: Partial<CodeCard> = {}): CodeCard => ({ artifactId, title: artifactId, threadId: `t-${artifactId}`, projectId: null, placed: false, away: null, near: false, about: null, app: null, repository: null, start: null, mode: "edits", copyId: null, last: "Done.", working: false, helpers: 0, changedAt: 1, begunAt: null, look: null, ...more });
const page = (cards: CodeCard[], asked: string | null, on = { home: vi.fn(), open: vi.fn(), chat: vi.fn() }) => {
  render(<WithProjects cards={cards} asked={asked} onPage={asked ? `t-${asked}` : null} menu={null} onHome={on.home} onOpen={on.open} onChat={on.chat}><SideButton /><p>page</p></WithProjects>);
  return on;
};

beforeEach(() => { window.localStorage.clear(); runs.tabs = []; });
afterEach(cleanup);

describe("Code's own sidebar", () => {
  it("goes from one project to another, to its helpers and to the overview", () => {
    runs.tabs = [{ threadId: "t-b", runId: "r", run: { status: "running" }, helpers: [{ threadId: "h", name: "Sounds" }] }];
    const on = page([card("a"), card("b")], "a");
    expect(document.querySelector("[data-rail-work=a]")!.getAttribute("aria-current")).toBe("true");
    fireEvent.click(document.querySelector("[data-rail-work=b]")!);
    expect(on.open).toHaveBeenCalledWith(expect.objectContaining({ artifactId: "b" }));
    fireEvent.click(screen.getByText("Sounds"));
    expect(on.chat).toHaveBeenCalledWith(expect.objectContaining({ artifactId: "b" }), "h");
    fireEvent.click(screen.getByText("Overview"));
    expect(on.home).toHaveBeenCalled();
  });

  it("has one row for a project, whatever goes on in its chat", () => {
    page([card("a"), card("b")], "a");
    expect(screen.queryByText("Main chat")).toBeNull();
    expect(document.querySelectorAll("[data-rail-work=a]")).toHaveLength(1);
  });

  it("is put away and stays away until it is asked for", () => {
    page([card("a")], null);
    act(() => screen.getByLabelText("Hide the projects").click());
    expect(screen.queryByText("Overview")).toBeNull();
    expect(window.localStorage.getItem("spectra.code.side")).toBe("closed");
    act(() => screen.getByLabelText("Show the projects").click());
    expect(screen.getByText("Overview")).toBeTruthy();
  });

  it("is not there before the first project", () => {
    page([], null);
    expect(screen.queryByText("Overview")).toBeNull();
    expect(screen.queryByLabelText("Show the projects")).toBeNull();
  });

  it("needs more room when a panel stands beside the chat", () => {
    expect([sideFits(900, false), sideFits(900, true), sideFits(1200, true), sideFits(390, false)]).toEqual([true, false, true, false]);
  });
});
