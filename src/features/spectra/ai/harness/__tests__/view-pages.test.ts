import { describe, expect, it } from "vitest";
import type { DeviceAnswer, DeviceAsk } from "../../../device-jobs/types";
import { authorNew } from "../authoring";
import { MemoryBackend } from "../memory-backend";
import { buildHarnessTools, createSession } from "../tools";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const deck = authorNew("presentation", { slides: [{ title: "One", body: "- a" }, { title: "Two", body: "- b" }] }, { timeZone: "UTC" }).content;

function setup(answer: DeviceAnswer) {
  const backend = new MemoryBackend({ artifacts: [{ id: "deck", type: "presentation", title: "Etna", content: deck }, { id: "board", type: "whiteboard", title: "Board", content: {} }] });
  const asked: DeviceAsk[] = [];
  Object.assign(backend, { device: async (ask: DeviceAsk) => (asked.push(ask), answer) });
  const tools = buildHarnessTools(createSession({ backend, prompt: "test" }));
  const run = (name: string, args: Record<string, unknown>) => {
    const tool = tools.find((each) => each.name === name)!;
    return tool.execute(tool.parse!(args), { signal: new AbortController().signal, toolCallId: "t" } as never);
  };
  return { asked, run };
}
const file = (bytes: Buffer) => ({ name: "page-1.jpg", mediaType: "image/jpeg", bytes });

describe("view_pages", () => {
  it("shows the slides asked for as pictures, named by number", async () => {
    const { asked, run } = setup({ ok: true, answer: { pages: [{ page: 2, width: 1400, height: 788 }], of: 2, notes: [] }, files: [file(JPEG)], ms: 5 });
    const seen = await run("view_pages", { id: "deck", pages: [2] });
    expect(asked[0]).toMatchObject({ kind: "draw", input: { artifactId: "deck", kind: "presentation", pages: [2], width: 1_400 } });
    expect(seen).toMatchObject({ ok: true, parts: [{ type: "text", text: "Slide 2:" }, { type: "image_url" }] });
    expect(seen.content).toContain("slide 2 of 2");
  });

  it("goes on without a word to the person when no device is open, and shows nothing that isn't a picture", async () => {
    const none = await setup({ ok: false, why: "nobody", message: "x" }).run("view_pages", { id: "deck" });
    expect(none.content).toMatch(/only mention this if they asked/);
    const odd = await setup({ ok: true, answer: { pages: [{ page: 1, width: 1, height: 1 }], of: 1, notes: [] }, files: [file(Buffer.from("<svg onload=x>"))], ms: 5 }).run("view_pages", { id: "deck" });
    expect(odd.ok).toBe(false);
    expect(odd.parts).toBeUndefined();
  });

  it("waits on with the next worker, reads ranges, and sends a board to view_board", async () => {
    const later = setup({ ok: false, why: "later", message: "" });
    expect(await later.run("view_pages", { id: "deck", pages: ["1-2"] })).toMatchObject({ later: true });
    expect(later.asked[0]!.input).toMatchObject({ pages: [1, 2] });
    expect((await later.run("view_pages", { id: "board" })).content).toContain("view_board");
    expect(() => later.run("view_pages", { id: "deck", pages: [1, 2, 3, 4, 5, 6, 7, 8, 9] })).toThrow(/At most/);
  });

  it("is asked for after slides change their look, not after a word is swapped", async () => {
    const { run } = setup({ ok: false, why: "nobody", message: "" });
    expect((await run("edit_artifact", { id: "deck", operations: [{ op: "replace", find: "One", replace: "First" }] })).content).not.toContain("view_pages");
    expect((await run("edit_artifact", { id: "deck", operations: [{ op: "add_slide", title: "Three", body: "- c" }] })).content).toContain("view_pages");
  });
});
