// @vitest-environment jsdom

import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spectraBus } from "@/features/spectra/events";
import { phoneTabRow } from "@/features/spectra/shell/phone";
import { asPhone } from "@/test/phone";
import { BottomSheet } from "../bottom-sheet";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { SidePanel } from "../side-panel";

/** The bar at the foot, as far as a page's panel knows it. */
const Bar = () => <div data-testid="bar" ref={phoneTabRow} />;

let leave = () => {};
beforeEach(() => {
  window.localStorage.clear();
  spectraBus.setQuery("side.open", null);
  leave = asPhone();
});
afterEach(() => {
  cleanup();
  leave();
});

function Sheet({ onAway }: { onAway?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open it
      </button>
      <BottomSheet
        open={open}
        label="Threads"
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) onAway?.();
        }}
      >
        <p>Every thread</p>
      </BottomSheet>
    </>
  );
}

const touch = (sheet: HTMLElement, type: string, y: number, at: number) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, { touches: { value: [{ clientX: 100, clientY: y }] }, timeStamp: { value: at } });
  act(() => void sheet.dispatchEvent(event));
};

describe("a sheet from the foot of a phone", () => {
  it("opens with its name, and its grip puts it away", async () => {
    render(<Sheet />);
    fireEvent.click(screen.getByRole("button", { name: "Open it" }));
    expect(screen.getByRole("dialog", { name: "Threads" }).textContent).toContain("Every thread");
    fireEvent.click(screen.getByRole("button", { name: "Close threads" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("leaves when it is pulled down, and springs back from a small pull", async () => {
    const away = vi.fn();
    render(<Sheet onAway={away} />);
    fireEvent.click(screen.getByRole("button", { name: "Open it" }));
    const sheet = screen.getByRole("dialog");
    Object.defineProperty(sheet, "offsetHeight", { value: 600 });

    touch(sheet, "touchstart", 100, 0);
    touch(sheet, "touchmove", 130, 400);
    expect(sheet.style.translate).toBe("0 30px");
    touch(sheet, "touchend", 130, 420);
    expect(sheet.style.translate).toBe("");
    expect(away).not.toHaveBeenCalled();

    touch(sheet, "touchstart", 100, 1000);
    touch(sheet, "touchmove", 300, 2000);
    touch(sheet, "touchend", 300, 2020);
    await waitFor(() => expect(away).toHaveBeenCalledOnce());
  });
});

describe("a page's panel on a phone", () => {
  it("is a tab on the bar that opens it as a sheet, closed until it is asked for", async () => {
    render(
      <>
        <Bar />
        <SidePanel id="test.details" title="Details" icon="info">
          <p>Panel body</p>
        </SidePanel>
      </>,
    );
    expect(screen.queryByText("Panel body")).toBeNull();
    const tab = screen.getByRole("button", { name: "Details" });
    expect(screen.getByTestId("bar").contains(tab)).toBe(true);
    expect(document.documentElement.dataset.spectraPanelTab).toBe("test.details");
    fireEvent.click(tab);
    expect(screen.getByRole("dialog", { name: "Details" }).textContent).toContain("Panel body");
    // What it was left as on a computer is not touched.
    expect(window.localStorage.getItem("spectra.panel.test.details")).toBeNull();

    cleanup();
    expect(document.documentElement.dataset.spectraPanelTab).toBeUndefined();
  });
});

describe("a popover on a phone", () => {
  const Card = ({ sheet }: { sheet?: boolean }) => (
    <Popover defaultOpen>
      <PopoverTrigger>Event</PopoverTrigger>
      <PopoverContent sheet={sheet} aria-label="Event card">
        <p>Biology HL</p>
      </PopoverContent>
    </Popover>
  );

  it("rises as a sheet when it holds a card, and stays by its button when it is small", () => {
    render(<Card sheet />);
    const card = screen.getByRole("dialog");
    expect(card.hasAttribute("data-dialog-sheet")).toBe(true);
    expect(card.querySelector("[data-sheet-grip]")).toBeTruthy();
    cleanup();
    render(<Card />);
    expect(screen.getByRole("dialog").hasAttribute("data-dialog-sheet")).toBe(false);
  });

  it("is an ordinary popover on a computer", () => {
    leave();
    render(<Card sheet />);
    expect(screen.getByRole("dialog").hasAttribute("data-dialog-sheet")).toBe(false);
  });
});
