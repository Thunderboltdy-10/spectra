// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "./dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./dropdown-menu";
import { closeHandOpened, HAND_OPENED, openAsHand, stopOpeningAsHand } from "./hand-open";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { SelectField } from "./select";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  act(() => closeHandOpened());
  stopOpeningAsHand();
  cleanup();
});

const hand = () => document.querySelector<HTMLElement>(HAND_OPENED);
const byHand = (run: () => void, from?: Element) => act(() => openAsHand(run, from));

function Menu({ onPick = () => undefined }: { onPick?: () => void }) {
  return (
    <>
      <input aria-label="theirs" />
      <DropdownMenu>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={onPick}>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

function Window() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <input aria-label="theirs" />
      <button onClick={() => setOpen(true)}>New</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>New folder</DialogTitle>
          <input aria-label="Name" />
        </DialogContent>
      </Dialog>
    </>
  );
}

describe("what Spectra's cursor opens beside someone at work", () => {
  it("shows the real menu without taking focus or holding the page", () => {
    render(<Menu />);
    const theirs = screen.getByLabelText("theirs");
    theirs.focus();
    const trigger = screen.getByText("More");
    byHand(() => void fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" }), trigger);
    expect(hand()?.textContent).toContain("Rename");
    expect(hand()?.hasAttribute("inert")).toBe(true);
    expect(document.activeElement).toBe(theirs);
    expect(document.body.style.pointerEvents).not.toBe("none");
    expect(theirs.closest("[aria-hidden='true']")).toBeNull();
    act(() => closeHandOpened());
    expect(trigger.dataset.state).toBe("closed");
    expect(document.activeElement).toBe(theirs);
  });

  it("opens the same menu for the person as always", () => {
    render(<Menu />);
    fireEvent.pointerDown(screen.getByText("More"), { button: 0, pointerType: "mouse" });
    expect(screen.getByText("Rename")).toBeTruthy();
    expect(hand()).toBeNull();
    expect(document.body.style.pointerEvents).toBe("none");
  });

  it("shows the real window with nothing dimmed and their focus where it was, and theirs opens as usual after", () => {
    render(<Window />);
    const theirs = screen.getByLabelText("theirs");
    theirs.focus();
    const button = screen.getByText("New");
    byHand(() => button.click(), button);
    expect(hand()?.textContent).toContain("New folder");
    expect(document.querySelector(".spectra-veil")).toBeNull();
    expect(document.activeElement).toBe(theirs);
    act(() => closeHandOpened());
    act(() => button.click());
    expect(hand()).toBeNull();
    expect(document.querySelector(".spectra-veil")).not.toBeNull();
  });

  it("opens a popover and a list of choices the same way", () => {
    render(
      <>
        <Popover>
          <PopoverTrigger>Share</PopoverTrigger>
          <PopoverContent>People</PopoverContent>
        </Popover>
        <SelectField ariaLabel="Theme" value="light" onChange={() => undefined} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
      </>,
    );
    const share = screen.getByText("Share");
    byHand(() => share.click(), share);
    expect(hand()?.textContent).toContain("People");
    act(() => closeHandOpened());
    const theme = screen.getByRole("combobox");
    byHand(() => void fireEvent.pointerDown(theme, { button: 0, pointerType: "mouse" }), theme);
    expect([...hand()!.querySelectorAll("[role='option']")].map((entry) => entry.textContent)).toEqual(["Light", "Dark"]);
    expect(theme.dataset.state).toBe("open");
    expect(document.body.style.pointerEvents).not.toBe("none");
  });
});
