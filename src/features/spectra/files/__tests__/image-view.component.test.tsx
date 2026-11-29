// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubViewerBrowser } from "./fake-pdfjs";
import ImageView from "../image-view";

// Room for the picture at its own size: 1200 × 800 inside the margins and the dock.
beforeEach(() => stubViewerBrowser({ width: 1264, height: 904 }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function loaded() {
  const picture = screen.getByRole("img", { name: "Garden.jpg" }) as HTMLImageElement;
  Object.defineProperty(picture, "naturalWidth", { value: 1200 });
  Object.defineProperty(picture, "naturalHeight", { value: 800 });
  fireEvent.load(picture);
  return picture;
}

describe("Spectra's picture viewer", () => {
  it("shows the picture fitted, with zoom and turn controls once it has loaded", () => {
    render(<ImageView url="/garden" filename="Garden.jpg" />);
    expect(screen.queryByRole("toolbar")).toBeNull();
    const picture = loaded();
    expect(screen.getByRole("toolbar", { name: "Picture controls" })).toBeTruthy();
    expect(picture.style.transform).toContain("rotate(0deg) scale(1)");
    expect(screen.getByRole("button", { name: "Zoom 100%, fitted" })).toBeTruthy();
  });

  it("zooms in and back to fit, and turns a quarter at a time", () => {
    render(<ImageView url="/garden" filename="Garden.jpg" />);
    const picture = loaded();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(picture.style.transform).toContain("scale(1.1)");
    expect(picture.hasAttribute("data-glide")).toBe(true);
    fireEvent.keyDown(window, { key: "0" });
    expect(picture.style.transform).toContain("scale(1)");
    fireEvent.click(screen.getByRole("button", { name: "Turn" }));
    expect(picture.style.transform).toContain("rotate(90deg)");
    fireEvent.keyDown(window, { key: "r" });
    expect(picture.style.transform).toContain("rotate(180deg)");
  });

  it("says so in one line when the picture can't be shown", () => {
    const failed = vi.fn();
    render(<ImageView url="/garden" filename="Garden.jpg" onFailed={failed} />);
    fireEvent.error(screen.getByRole("img", { name: "Garden.jpg" }));
    expect(screen.getByText("Garden.jpg didn't show here.")).toBeTruthy();
    expect(failed).toHaveBeenCalled();
  });
});
