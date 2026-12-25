// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../threads/threads-view", async () => {
  const { forwardRef } = await import("react");
  return {
    ThreadsBrowser: forwardRef(function ThreadsBrowser({ onChoose }: { onChoose: (thread: unknown) => void }, _ref) {
      return (
        <button type="button" onClick={() => onChoose({ _id: "t1" })}>
          Essay plan
        </button>
      );
    }),
  };
});

import { ChatThreadColumn } from "../chat/chat-thread-column";
import { useThreadColumn } from "../chat/use-thread-column";

afterEach(cleanup);
const lead = () => document.documentElement.style.getPropertyValue("--spectra-lead-width");
const frame = () => act(async () => void (await new Promise((done) => window.requestAnimationFrame(done))));

describe("the threads beside a conversation", () => {
  it("moves the island over while it has room, and not while it lies over the page", async () => {
    const { result, rerender } = renderHook(({ over }) => useThreadColumn(false, over), { initialProps: { over: false } });
    await frame();
    act(() => result.current.setOpen(true));
    expect(lead()).toBe("304px");
    // The window got too narrow for both: it steps aside until it is asked for.
    rerender({ over: true });
    expect(result.current.open).toBe(false);
    act(() => result.current.setOpen(true));
    expect(result.current.open).toBe(true);
    expect(lead()).toBe("");
  });

  it("stays open when the page opened with it, however narrow", () => {
    const { result, rerender } = renderHook(({ over }) => useThreadColumn(false, over), { initialProps: { over: false } });
    act(() => result.current.setOpen(true));
    rerender({ over: true });
    expect(result.current.open).toBe(true);
  });

  it("over the page, leaves with a press outside, with Escape and with a thread chosen", () => {
    const hide = vi.fn();
    const choose = vi.fn();
    render(
      <>
        <p>The conversation</p>
        <ChatThreadColumn over selectedId={null} onChoose={choose} onNewThread={() => {}} onHide={hide} />
      </>,
    );
    fireEvent.pointerDown(screen.getByRole("heading", { name: "Threads" }));
    expect(hide).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByText("The conversation"));
    expect(hide).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(hide).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Essay plan" }));
    expect(hide).toHaveBeenCalledTimes(3);
    expect(choose).toHaveBeenCalledOnce();
  });

  it("beside the conversation, stays until it is hidden", () => {
    const hide = vi.fn();
    render(<ChatThreadColumn selectedId={null} onChoose={() => {}} onNewThread={() => {}} onHide={hide} />);
    fireEvent.pointerDown(document.body);
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Essay plan" }));
    expect(hide).not.toHaveBeenCalled();
    expect(screen.getByRole("separator", { name: "Resize threads" })).toBeTruthy();
  });
});
