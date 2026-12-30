// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ view: { phase: "ready", trusted: false } as { phase: string; trusted: boolean | null }, here: false, letIn: vi.fn(), line: {} as { onNumber: ((number: string) => void) | null; letIn: unknown } }));
vi.mock("../../say", () => ({ onThisComputer: () => world.here }));
vi.mock("../afar/computers", () => ({ useComputers: () => new Map([["pc", world.view]]), computer: () => ({ line: world.line }) }));

import { WritingThere } from "../afar/writing-there";

const there = { computerId: "pc", name: "Studio PC" };
const show = () => {
  const onHeld = vi.fn();
  render(<WritingThere there={there} onHeld={onHeld} />);
  return onHeld;
};

beforeEach(() => {
  world.view = { phase: "ready", trusted: false };
  world.here = false;
  world.letIn.mockReset();
  world.line = { onNumber: null, letIn: world.letIn };
});
afterEach(cleanup);

it("lets a device in from the field's own place, with the number the computer shows", async () => {
  let yes: (trusted: boolean) => void = () => undefined;
  world.letIn.mockReturnValue(new Promise<boolean>((resolve) => (yes = resolve)));
  const onHeld = show();
  expect(onHeld).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByRole("button", { name: "Let this device in" }));
  act(() => world.line.onNumber?.("4821"));
  expect(screen.getByRole("status").textContent).toContain("Say yes on Studio PC if it shows 4821");
  await act(async () => yes(false));
  expect(screen.getByRole("alert").textContent).toBe("The computer said no.");
  expect(screen.getByRole("button", { name: "Ask again" })).toBeTruthy();
});

it("leaves the field alone on the computer itself, for a device that is let in, and while it asks", () => {
  for (const [here, view] of [[true, { phase: "ready", trusted: false }], [false, { phase: "ready", trusted: true }], [false, { phase: "ready", trusted: null }], [false, { phase: "joining", trusted: null }]] as const) {
    world.here = here;
    world.view = view;
    const onHeld = show();
    expect(onHeld).not.toHaveBeenCalledWith(true);
    expect(document.body.textContent).toBe("");
    cleanup();
  }
});

it("says that writing waits while the computer is away", () => {
  world.view = { phase: "asleep", trusted: null };
  expect(show()).toHaveBeenLastCalledWith(true);
  expect(screen.getByRole("status").textContent).toContain("Writing waits until Studio PC is back");
});
