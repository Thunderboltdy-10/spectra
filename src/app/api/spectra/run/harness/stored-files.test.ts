import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/spectra/lenses/native-payload-server", () => ({ ensureImportedNativePayload: vi.fn(), fetchVerifiedNativePayload: vi.fn() }));
const { asReadable } = await import("./stored-files");
const bytes = (words: string) => new TextEncoder().encode(words);

describe("a stored file as something to read", () => {
  it("goes by what the bytes are, whatever the name says", () => {
    expect(asReadable("a.bin", "bin", "application/octet-stream", bytes("%PDF-1.7 ..."))?.handling).toBe("pdf");
    expect(asReadable("a.txt", "txt", "text/plain", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))?.handling).toBe("image");
    expect(asReadable("notes.py", "py", "application/octet-stream", bytes("print('hi')"))).toMatchObject({ handling: "text", data: "print('hi')" });
    expect(asReadable("a.docx", "docx", "x/y", bytes("PK"))?.handling).toBe("docx");
  });

  it("has nothing to give for a kind without words or a picture", () => {
    expect(asReadable("a.zip", "zip", "application/zip", new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 1]))).toBeNull();
    expect(asReadable("a.dat", "dat", "x/y", new Uint8Array(200).fill(0xff))).toBeNull();
  });
});

describe("a file's reading kept by version", () => {
  it("reads a version once and keeps it apart from the next", async () => {
    const { keepReading, keptReading } = await import("./stored-files");
    keepReading("v1", [{ type: "text", text: "File cells.pdf, page 1: Mitosis" }]);
    expect(keptReading("v1")).toEqual([{ type: "text", text: "File cells.pdf, page 1: Mitosis" }]);
    expect(keptReading("v2")).toBeNull();
  });
});
