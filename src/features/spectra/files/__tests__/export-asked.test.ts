// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readExportAnswer, readExportedFile, readExportRequest } from "../../../../../shared/exported-file";
import type { HarnessSession } from "../../ai/harness/tools/shared";
import { exportArtifactTool } from "../../ai/harness/tools/export";
import type { ToolContext } from "../../ai/harness/types";

/* An export the AI asks for: the tool, the job on the person's device, and what crosses between them. */

const exportWorks = vi.hoisted(() => vi.fn());
vi.mock("../export-works", () => ({ exportWorks }));
const openCloudUpload = vi.hoisted(() => vi.fn());
vi.mock("../../connectors/cloud-links", () => ({ openCloudUpload }));

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const kinds: Record<string, string> = { essay: "document", deck: "presentation", cards: "flashcard_deck" };
function tool(answer: unknown) {
  const device = vi.fn(async (ask: { kind: string; title: string; input: unknown }) => { void ask; return answer; });
  const backend = { device, getArtifact: async (id: string) => (kinds[id] ? { id, title: `My ${id}`, type: kinds[id], content: {} } : null) };
  const session = { backend, titles: new Map(), created: new Map() } as unknown as HarnessSession;
  const made = exportArtifactTool(session);
  const run = (args: Record<string, unknown>, ctx: Partial<ToolContext> = { runId: "run" }) => made.execute(made.parse!(args), { signal: new AbortController().signal, toolCallId: "call", ...ctx } as ToolContext);
  return { device, run };
}
const done = (answer: object) => ({ ok: true, answer });

describe("export_artifact", () => {
  it("makes the best file for the type and gives the reply a card for it", async () => {
    const { device, run } = tool(done({ name: "My essay.pdf", bytes: 20_480, count: 1, notes: ["1 video is left out."] }));
    const result = await run({ ids: ["essay"] });
    expect(device.mock.calls[0]![0]).toMatchObject({ kind: "export", title: "My essay, PDF", input: { format: "pdf", packing: "one", works: [{ artifactId: "essay", kind: "document" }] } });
    expect(result).toMatchObject({ ok: true, widget: { html: "", file: { name: "My essay.pdf", format: "pdf", bytes: 20_480 } } });
    expect(result.content).toContain("1 video is left out.");
  });

  it("asks the page itself to offer the file where there is no reply of Spectra's to hold a card", async () => {
    const { device, run } = tool(done({ name: "My essay.pdf", bytes: 9, count: 1, notes: [] }));
    const result = await run({ ids: ["essay"] }, {});
    expect(device.mock.calls[0]![0].input).toMatchObject({ offer: true });
    expect(result.widget).toBeUndefined();
    expect(result.content).toContain("Save button");
  });

  it("prints as a job of its own", async () => {
    const { device, run } = tool(done({ name: "My deck", bytes: 0, count: 1, notes: [], printed: true }));
    expect((await run({ ids: ["deck"], format: "print" })).content).toContain("print window");
    expect(device.mock.calls[0]![0].kind).toBe("print");
  });

  it("says what can be made when the format doesn't fit, and which ids are nobody's", async () => {
    const { device, run } = tool(done({}));
    const wrong = await run({ ids: ["cards"], format: "powerpoint" });
    expect(wrong).toMatchObject({ ok: false });
    expect(wrong.content).toContain("anki");
    expect((await run({ ids: ["essay", "nothing"] })).content).toContain("nothing");
    expect(device).not.toHaveBeenCalled();
  });

  it("waits for a later worker, and passes on why a device couldn't", async () => {
    expect(await tool({ ok: false, why: "later", message: "" }).run({ ids: ["essay"] })).toMatchObject({ ok: false, later: true });
    expect(await tool({ ok: false, why: "nobody", message: "No device of theirs is open." }).run({ ids: ["essay"] })).toMatchObject({ ok: false, content: "No device of theirs is open." });
    expect(await tool(done({ bytes: 4 })).run({ ids: ["essay"] })).toMatchObject({ ok: false });
  });
});

describe("what crosses between the reply and the device", () => {
  const work = { artifactId: "essay", title: "My essay", kind: "document" };
  it("is read like anything from outside", () => {
    expect(readExportRequest({ works: [work, { artifactId: "../x y", kind: "document" }], format: "pdf", packing: "?" })).toEqual({ works: [work], format: "pdf", packing: "one", name: "My essay" });
    expect(readExportRequest({ works: [], format: "pdf" })).toBeNull();
    expect(readExportRequest({ works: [work], format: "__proto__" })).toBeNull();
    expect(readExportAnswer({ name: "a", opened: [{ title: "x", url: "javascript:alert(1)" }, { title: "y", url: "https://docs.example/y" }] })?.opened).toEqual([{ title: "y", url: "https://docs.example/y" }]);
    expect(readExportedFile({ works: [work], format: "pdf" })).toBeNull();
  });
});

describe("the job on the device", () => {
  const job = async (input: unknown) => (await import("../export-job")).runExportJob({ input, files: [], read: async () => null, signal: new AbortController().signal } as never);
  const input = { works: [{ artifactId: "essay", title: "My essay", kind: "document" }], format: "pdf", packing: "one", name: "My essay" };

  it("keeps the file here and answers with its name, size and what it leaves out", async () => {
    exportWorks.mockResolvedValue({ name: "My essay.pdf", blob: new Blob(["12345"]), count: 1, notes: ["One thing."] });
    expect(await job(input)).toEqual({ answer: { name: "My essay.pdf", bytes: 5, count: 1, notes: ["One thing."] } });
    await expect(job({ ...input, format: "exe" })).rejects.toThrow("can export");
  });

  it("answers before the print window holds the page up", async () => {
    vi.useFakeTimers();
    const open = vi.fn(async () => undefined);
    exportWorks.mockImplementation(async (_works, { holdPrint }) => { holdPrint(open); return { name: "My essay", count: 1, notes: [], printed: true }; });
    expect(await job({ ...input, format: "print" })).toMatchObject({ answer: { printed: true, bytes: 0 } });
    expect(open).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(open).toHaveBeenCalledOnce();
  });
});

describe("sending to a service", () => {
  const file = (size: number) => ({ name: "My essay.docx", mediaType: "application/x-test", bytes: new Uint8Array(size) });
  const reply = (body: object, status = 200) => new Response(JSON.stringify(body), { status });

  it("puts the file straight at the service, in pieces where it wants them", async () => {
    const { sendFile } = await import("../send-file");
    openCloudUpload.mockResolvedValue({ uploadUrl: "https://upload.example/1" });
    const put = vi.fn(async (_url: string, init: RequestInit) => { void init; return reply({ webUrl: "https://onedrive.example/doc" }); });
    vi.stubGlobal("fetch", put);
    const piece = 320 * 1024 * 32;
    expect(await sendFile("onedrive", file(piece + 10))).toBe("https://onedrive.example/doc");
    expect(put.mock.calls.map(([, init]) => (init.headers as Record<string, string>)["content-range"])).toEqual([`bytes 0-${piece - 1}/${piece + 10}`, `bytes ${piece}-${piece + 9}/${piece + 10}`]);
  });

  it("says why it didn't arrive", async () => {
    const { sendFile } = await import("../send-file");
    openCloudUpload.mockResolvedValue({ uploadUrl: "https://upload.example/1" });
    vi.stubGlobal("fetch", vi.fn(async () => reply({}, 507)));
    await expect(sendFile("google", file(4))).rejects.toThrow("It may be full.");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(sendFile("google", file(4))).rejects.toThrow("Check your connection");
    vi.stubGlobal("fetch", vi.fn(async () => reply({ webViewLink: "javascript:1" })));
    await expect(sendFile("google", file(4))).rejects.toThrow("didn’t reach");
  });
});
