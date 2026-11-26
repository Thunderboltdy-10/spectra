import { beforeEach, describe, expect, it, vi } from "vitest";
import { deviceStoreCall } from "@/lib/device-store";
import { importResource } from "@/lib/import-resource-server";
import { mutate } from "./io";

vi.mock("@/lib/device-store", () => ({ deviceStoreCall: vi.fn() }));
vi.mock("@/lib/import-resource-server", async (original) => ({
  ...(await original<typeof import("@/lib/import-resource-server")>()),
  importResource: vi.fn(async () => ({ artifactId: "made-1", nodeId: "node-1", nativeFormat: "pdf", bytes: 3, sha256: "x" })),
}));
vi.mock("./io", () => ({
  query: vi.fn(async (name: string) => name === "deviceWorks:settings"
    ? { accountId: "account-1" }
    : [{ grantId: "grant", relativePath: "Report.docx", nodeId: "node-9", name: "Report", kind: "work", workId: "work-9" }]),
  mutate: vi.fn(async () => null),
}));

const { bringFromComputer, readComputerNames } = await import("./computer-files");
const bridge = vi.mocked(deviceStoreCall);

beforeEach(() => vi.clearAllMocks());

describe("files on the computer", () => {
  it("says an older Bridge can't search, and gives its places instead", async () => {
    bridge.mockResolvedValueOnce({ path: "", entries: [{ name: "Documents", kind: "folder" }] });
    expect(await readComputerNames({ path: "", query: "essay" })).toMatchObject({ available: true, note: expect.stringContaining("list them by path") });
    bridge.mockResolvedValueOnce({ query: "essay", entries: [] });
    expect(await readComputerNames({ path: "", query: "essay" })).not.toHaveProperty("note");
  });

  it("brings copies and synced files in, filed where asked", async () => {
    bridge.mockResolvedValueOnce({ agreed: true, items: [
      { path: "Documents/Paper.pdf", name: "Paper.pdf", dataBase64: "YWJj" },
      { path: "Documents/Report.docx", synced: { grantId: "grant", relativePath: "Report.docx" } },
      { path: "Documents/Gone.txt", error: "That isn't there any more." },
    ] });
    const result = await bringFromComputer({ paths: ["a"], folderId: "folder-1" }, () => undefined);
    expect(result).toMatchObject({
      ok: true,
      came: [{ artifactId: "made-1" }, { artifactId: "work-9" }],
      failed: [{ path: "Documents/Gone.txt" }],
    });
    expect(importResource).toHaveBeenCalledWith(expect.objectContaining({ mimeType: "application/pdf", parentNodeId: "folder-1" }));
    expect(mutate).toHaveBeenCalledWith("orgTree:createReference", { targetNodeId: "node-9", parentId: "folder-1" });
  });

  it("brings nothing in when the person says not now", async () => {
    bridge.mockResolvedValueOnce({ agreed: false, items: [] });
    expect(await bringFromComputer({ paths: ["a"] }, () => undefined)).toMatchObject({ ok: false, status: "declined" });
    expect(importResource).not.toHaveBeenCalled();
  });

  it("asks through the page when the Bridge is an older one", async () => {
    bridge.mockRejectedValueOnce(new Error("Unknown request"));
    const older = vi.fn();
    expect(await bringFromComputer({ paths: ["Documents/A.docx", "Documents/B.docx"] }, older)).toMatchObject({ status: "asked" });
    expect(older).toHaveBeenCalledWith("Documents/A.docx");
  });
});
