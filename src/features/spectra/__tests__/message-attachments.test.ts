import { describe, expect, it } from "vitest";
import { attachmentsToSend, decodeText, type CommandAttachment } from "../components/command-attachments";
import { attachmentParts } from "@/app/api/spectra/run/harness/environment";
import { decodeBase64DataUrl } from "../../../../shared/parser-limits";

describe("files sent with a message", () => {
  it("reads writing in the encodings computers use, and nothing that is not writing", () => {
    expect(decodeText(new TextEncoder().encode("café"))).toBe("café");
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x68, 0, 0x69, 0]))).toBe("hi");
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBe("café");
    expect(decodeText(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toBeNull();
  });

  it("sends only what could be read", () => {
    const base = { name: "a.txt", size: 1, mimeType: "text/plain", handling: "text" as const };
    const sent = attachmentsToSend([
      { ...base, id: "1", data: "words" },
      { ...base, id: "2", error: "Could not be read." },
    ] as CommandAttachment[]);
    expect(sent.map((file) => file.id)).toEqual(["1"]);
  });

  it("shows a scanned PDF's pages beside it, once", () => {
    const parts = attachmentParts([
      { id: "pdf", name: "scan.pdf", mimeType: "application/pdf", size: 10, handling: "pdf", data: "AAAA", pageCount: 1 },
      { id: "p1", name: "scan.pdf p1", mimeType: "image/jpeg", size: 10, handling: "image", data: "BBBB", pageOf: "pdf" },
    ] as never);
    expect(parts.filter((part) => part.type === "image_url")).toHaveLength(1);
    expect(parts.filter((part) => part.type === "file")).toHaveLength(1);
  });

  it("decodes a file of many megabytes", () => {
    const large = Buffer.alloc(6 * 1024 * 1024, 7).toString("base64");
    const decoded = decodeBase64DataUrl(`data:application/pdf;base64,${large}`, "large.pdf");
    expect(JSON.stringify(decoded).length).toBeGreaterThan(10);
  });
});
