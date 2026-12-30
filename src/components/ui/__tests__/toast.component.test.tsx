// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Toaster } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { comingOver, sayComing, sayStarted } from "@/features/spectra/connectors/coming-toast";
import { toast } from "../toast";

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const box = (words: string) => screen.getByText(words).closest("[data-sonner-toast]") as HTMLElement;
const close = async (words: string) => {
  fireEvent.click(box(words).querySelector("[data-close-button]")!);
  await pass(500);
};

beforeEach(() => {
  vi.useFakeTimers();
  render(<Toaster closeButton />);
});
afterEach(async () => {
  comingOver();
  act(() => toast.forget());
  await pass(500);
  cleanup();
  vi.useRealTimers();
});

it("can be closed while something is still going, and stays until then", async () => {
  act(() => void toast.loading("Making the file", { action: { label: "Stop", onClick: () => {} } }));
  await pass(60_000);
  expect(box("Making the file").querySelector("[data-icon] svg")).toBeTruthy();
  await close("Making the file");
  expect(screen.queryByText("Making the file")).toBeNull();
});

it("goes by itself once it says how it ended", async () => {
  let id: string | number = "";
  act(() => void (id = toast.loading("Adding 3 files")));
  await pass(100);
  act(() => void toast.success("3 files added", { id }));
  await pass(100);
  expect(box("3 files added").querySelector(".animate-spin")).toBeNull();
  await pass(5_000);
  expect(screen.queryByText("3 files added")).toBeNull();
});

it("follows what is coming in until it is closed, and says so again only for something new", async () => {
  act(() => sayStarted("Bringing in “Biology”", {}));
  await pass(100);
  act(() => sayComing("Bringing in “Biology”, 3 files", {}));
  await pass(100);
  await close("Bringing in “Biology”, 3 files");
  act(() => sayComing("Bringing in “Biology”, 9 files", {}));
  await pass(100);
  expect(screen.queryByText(/Bringing in/)).toBeNull();
  act(() => sayStarted("Bringing in “History”", {}));
  await pass(100);
  expect(box("Bringing in “History”")).toBeTruthy();
  act(() => comingOver());
  await pass(500);
  act(() => sayComing("Bringing in “Physics”", {}));
  await pass(100);
  expect(box("Bringing in “Physics”")).toBeTruthy();
});

it("leaves nothing for the next account, not even how something of the last one ended", async () => {
  let id: string | number = "";
  act(() => void (id = toast.loading("Adding essay.docx")));
  await pass(100);
  act(() => toast.forget());
  // It is told to go, and then goes.
  await pass(100);
  await pass(500);
  act(() => void toast.success("essay.docx added", { id }));
  await pass(100);
  expect(screen.queryByText(/essay\.docx/)).toBeNull();
  act(() => void toast.success("Welcome"));
  await pass(100);
  expect(box("Welcome")).toBeTruthy();
});
