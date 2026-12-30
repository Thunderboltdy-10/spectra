// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  saved: true,
  accounts: [] as Array<{ _id: string; provider: string; nickname: string }>,
  exportWorks: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
  connect: vi.fn(),
}));
vi.mock("convex/react", () => ({ useConvexAuth: () => ({ isAuthenticated: true }), useQuery: () => world.accounts }));
vi.mock("../export-works", () => ({ exportWorks: world.exportWorks }));
vi.mock("@/components/ui/toast", () => ({ toast: world.toast }));
vi.mock("../../connections/connect-sheet-store", () => ({ openConnectSheet: world.connect }));
vi.mock("../../components/artifact-studio-file-utils", () => ({ downloadDocumentBlob: vi.fn(async () => world.saved) }));

import { ExportDialog } from "../../organization/export-dialog";

const essay = { artifactId: "a1", title: "Essay", kind: "document" };
const talk = { artifactId: "a2", title: "Talk", kind: "presentation" };
const made = (more: object = {}) => ({ name: "Essay.docx", blob: new Blob(["x"]), count: 1, notes: [], ...more });
const row = (name: RegExp) => screen.getByRole("button", { name });

describe("the export list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    world.saved = true;
    world.accounts = [{ _id: "g1", provider: "google", nickname: "School" }];
    world.exportWorks.mockResolvedValue(made());
  });
  afterEach(cleanup);

  it("lists what the work can become, best first", () => {
    render(<ExportDialog works={[essay]} name="Essay" onClose={vi.fn()} />);
    expect(screen.getAllByRole("listitem").map((item) => item.querySelector(".export-row-label")!.textContent)).toEqual(["PDF", "Print", "Word", "Google Drive", "OneDrive", "Markdown", "Pictures"]);
  });

  it("stays open when Save as is closed, and closes once the file is kept", async () => {
    world.saved = false;
    const onClose = vi.fn();
    render(<ExportDialog works={[essay]} name="Essay" onClose={onClose} />);
    fireEvent.click(row(/^Word/));
    await waitFor(() => expect(world.exportWorks).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(row(/^Word/)).toHaveProperty("disabled", false));
    expect(onClose).not.toHaveBeenCalled();
    world.saved = true;
    fireEvent.click(row(/^Word/));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(world.toast.success).toHaveBeenCalledWith("Exported Essay.docx", { description: undefined });
  });

  it("says what the file couldn't hold once it is made", async () => {
    world.exportWorks.mockResolvedValue(made({ notes: ["A film is left out, as Word can't play it."] }));
    render(<ExportDialog works={[essay]} name="Essay" onClose={vi.fn()} />);
    fireEvent.click(row(/^Word/));
    await waitFor(() => expect(world.toast.warning).toHaveBeenCalledWith("Exported Essay.docx", { description: "A film is left out, as Word can't play it." }));
  });

  it("can be stopped, and says why when it fails", async () => {
    world.exportWorks.mockImplementationOnce((_: unknown, { signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))));
    render(<ExportDialog works={[essay]} name="Essay" onClose={vi.fn()} />);
    fireEvent.click(row(/^PDF/));
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await waitFor(() => expect(row(/^PDF/)).toHaveProperty("disabled", false));
    expect(world.toast.error).not.toHaveBeenCalled();
    world.exportWorks.mockRejectedValueOnce(new Error("The file couldn't be read. Try again."));
    fireEvent.click(row(/^PDF/));
    await waitFor(() => expect(world.toast.error).toHaveBeenCalledWith("The file couldn't be read. Try again."));
  });

  it("sends to the account that is connected, and offers to connect the other", async () => {
    world.exportWorks.mockResolvedValue(made({ blob: null, opened: [{ title: "Essay", url: "https://docs.google.com/x" }] }));
    const onClose = vi.fn();
    render(<ExportDialog works={[essay]} name="Essay" onClose={onClose} />);
    fireEvent.click(row(/^Google Drive/));
    await waitFor(() => expect(world.exportWorks).toHaveBeenCalledWith([essay], expect.objectContaining({ format: "google", connectionId: "g1" })));
    await waitFor(() => expect(world.toast.success).toHaveBeenCalledWith("“Essay” is in Google Drive", expect.objectContaining({ action: expect.objectContaining({ label: "Open" }) })));
    cleanup();
    render(<ExportDialog works={[essay]} name="Essay" onClose={onClose} />);
    fireEvent.click(row(/OneDrive.*Connect/));
    expect(world.connect).toHaveBeenCalledWith({ provider: "microsoft", ticked: ["files"] });
  });

  it("joins several into one file, or keeps each its own", async () => {
    render(<ExportDialog works={[essay, talk]} name="Chemistry" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("radio", { name: "One each, in a zip" }));
    fireEvent.click(row(/^PDF/));
    await waitFor(() => expect(world.exportWorks).toHaveBeenCalledWith([essay, talk], expect.objectContaining({ format: "pdf", packing: "zip" })));
  });
});
