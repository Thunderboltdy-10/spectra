// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({ user: { primaryEmailAddress: { emailAddress: "sam@example.com" } } }),
  useClerk: () => ({ signOut: vi.fn() }),
}));

import { ConnectAssistant } from "../connect-assistant";

const show = (holdsMs: number) => render(<ConnectAssistant request="sealed" assistant="ChatGPT" asksToEdit endsAt={Date.now() + holdsMs} />);

describe("connecting an assistant", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("says the link has expired while the page is still open, and offers nothing that can't work", () => {
    show(60_000);
    expect(screen.getByRole("button", { name: "Connect ChatGPT" })).toBeTruthy();
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.getByRole("alert").textContent).toContain("Nothing was connected");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says so when the server finds it expired first", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "late" }, { status: 410 })));
    show(60_000);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Connect ChatGPT" }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole("alert").textContent).toContain("This link has expired");
  });
});
