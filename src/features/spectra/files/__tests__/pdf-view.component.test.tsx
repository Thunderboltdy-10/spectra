// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePdfjs, stubViewerBrowser } from "./fake-pdfjs";

const pdf = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/pdfjs", () => ({ loadPdfjs: async () => pdf.current, pdfParts: () => ({}) }));

import PdfView from "../pdf-view";

beforeEach(() => {
  stubViewerBrowser();
  pdf.current = fakePdfjs([["Cell ", "division and the cell cycle"], ["Mitosis"], ["Meiosis and cells"]]);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Spectra's PDF viewer", () => {
  it("opens the file in pdf.js and lays out every page, with the page number and zoom", async () => {
    render(<PdfView url="/api/spectra/native?artifactId=w1" filename="Biology.pdf" />);
    const dock = await screen.findByRole("toolbar", { name: "PDF controls" });
    expect((pdf.current as ReturnType<typeof fakePdfjs>).getDocument).toHaveBeenCalledWith(expect.objectContaining({ url: "/api/spectra/native?artifactId=w1" }));
    expect(screen.getAllByRole("group", { name: /^Page \d$/ })).toHaveLength(3);
    expect(screen.getByLabelText("Page 1 of 3. Type a page to go to it")).toBeTruthy();
    expect(dock.textContent).toContain("/ 3");
    expect(screen.getByRole("button", { name: "Zoom 100%, fitted" })).toBeTruthy();
  });

  it("reads the bytes where they are kept, and through the server when that fails", async () => {
    const fake = fakePdfjs([["Cell"]]);
    const opens = fake.getDocument.getMockImplementation()!;
    fake.getDocument.mockImplementationOnce(() => ({ ...opens(), promise: Promise.reject(new Error("expired")) }) as never);
    pdf.current = fake;
    render(<PdfView url="/through-the-server" direct={Promise.resolve("https://kept.test/b/1")} filename="Biology.pdf" />);
    await screen.findByRole("toolbar", { name: "PDF controls" });
    expect((fake.getDocument.mock.calls as unknown as Array<[{ url: string }]>).map(([asked]) => asked.url)).toEqual(["https://kept.test/b/1", "/through-the-server"]);
  });

  it("zooms by step and fits again, from the dock and the keyboard", async () => {
    render(<PdfView url="/x.pdf" filename="Biology.pdf" />);
    await screen.findByRole("toolbar", { name: "PDF controls" });
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByRole("button", { name: "Zoom 110%. Fit to the view" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "+" });
    expect(screen.getByRole("button", { name: "Zoom 125%. Fit to the view" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "0" });
    expect(screen.getByRole("button", { name: "Zoom 100%, fitted" })).toBeTruthy();
  });

  it("finds words on every page, counts them and marks them on the page", async () => {
    render(<PdfView url="/x.pdf" filename="Biology.pdf" />);
    await screen.findByRole("toolbar", { name: "PDF controls" });
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    const field = await screen.findByRole("textbox", { name: "Find in this PDF" });
    fireEvent.change(field, { target: { value: "cell" } });
    await waitFor(() => expect(screen.getByText("1 of 3")).toBeTruthy());
    await waitFor(() => expect(document.querySelectorAll("mark.pdf-hit").length).toBeGreaterThan(0));
    expect(document.querySelector("mark.pdf-hit[data-current]")?.textContent).toBe("Cell");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByText("2 of 3")).toBeTruthy();
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    expect(screen.getByText("1 of 3")).toBeTruthy();
    fireEvent.change(field, { target: { value: "photosynthesis" } });
    expect(screen.getByText("None")).toBeTruthy();
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Find in this PDF" })).toBeNull());
  });

  it("says plainly when a PDF is locked or broken", async () => {
    const locked = fakePdfjs([["x"]]);
    locked.getDocument.mockImplementation(() => {
      const task = { onPassword: undefined as undefined | (() => void), promise: new Promise<never>(() => undefined), destroy: async () => undefined };
      queueMicrotask(() => task.onPassword?.());
      return task;
    });
    pdf.current = locked;
    render(<PdfView url="/x.pdf" filename="Exam.pdf" />);
    expect(await screen.findByText("Exam.pdf is locked with a password.")).toBeTruthy();
    cleanup();

    const broken = fakePdfjs([]);
    broken.getDocument.mockImplementation(() => ({ onPassword: undefined, promise: Promise.reject(new Error("bad")), destroy: async () => undefined }));
    pdf.current = broken;
    const failed = vi.fn();
    await act(async () => {
      render(<PdfView url="/x.pdf" filename="Broken.pdf" onFailed={failed} />);
    });
    expect(await screen.findByText("Broken.pdf didn't open here.")).toBeTruthy();
    expect(failed).toHaveBeenCalled();
  });
});
