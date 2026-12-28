// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useParkedSheets, useSettledLayout } from "../settle-layout";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

function open(paragraphs: number) {
  const host = document.createElement("div");
  document.body.append(host);
  const editor = new Editor({ element: host, extensions: [StarterKit], content: "<p>One</p>".repeat(paragraphs) });
  return { host, editor, root: { current: host } };
}
const settleRules = () => [...document.querySelectorAll("style")].flatMap((style) => [...(style.sheet?.cssRules ?? [])]).filter((rule) => rule.cssText.includes("data-settle="));

it("leaves none of its own rules behind once everything is laid out", () => {
  const { host, editor, root } = open(80);
  renderHook(() => useSettledLayout(editor, root, true));
  act(() => void vi.advanceTimersByTime(40));
  expect(settleRules().length).toBeGreaterThan(0);
  act(() => void vi.advanceTimersByTime(2_000));
  expect(settleRules()).toHaveLength(0);
  expect(host.dataset.settled).toBe("true");
});

it("skips what is out of view only in a document of very many parts", () => {
  const small = open(20);
  renderHook(() => useParkedSheets(small.editor, small.root, true));
  const large = open(5_100);
  const { unmount } = renderHook(() => useParkedSheets(large.editor, large.root, true));
  act(() => void vi.advanceTimersByTime(1_000));
  expect(small.host.dataset.parked).toBeUndefined();
  expect(large.host.dataset.parked).toBe("true");
  unmount();
  expect(large.host.dataset.parked).toBeUndefined();
});
