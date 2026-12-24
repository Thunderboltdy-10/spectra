// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const saved = vi.hoisted(() => ({ answer: true }));
vi.mock("../export-works", () => ({
  printWork: vi.fn(async () => false),
  exportWorks: vi.fn(async () => ({ name: "Essay.docx", blob: new Blob(["x"]), count: 1 })),
}));
vi.mock("../../components/artifact-studio-file-utils", () => ({ downloadDocumentBlob: vi.fn(async () => saved.answer) }));

import { ExportDialog } from "../../organization/export-dialog";

const works = [{ artifactId: "a1", title: "Essay", kind: "document" as const }];

describe("the Export window", () => {
  afterEach(cleanup);

  it("says a file was exported only once it has been saved", async () => {
    saved.answer = false;
    const onClose = vi.fn();
    render(<ExportDialog works={works} name="Essay" onClose={onClose} />);
    fireEvent.click(screen.getByRole("radio", { name: /Office/ }));
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    // "Save as" was closed: the window waits as it was.
    await waitFor(() => expect(screen.getByRole("button", { name: "Export" })).toHaveProperty("disabled", false));
    expect(screen.queryByRole("button", { name: "Exported" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    saved.answer = true;
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await screen.findByRole("button", { name: "Exported" });
    await waitFor(() => expect(onClose).toHaveBeenCalled(), { timeout: 2_000 });
  });
});
