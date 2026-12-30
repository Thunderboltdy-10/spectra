import { describe, expect, it, vi } from "vitest";
import { documentContentToProseMirrorJson } from "../../../lenses/document-projection";
import type { BroughtPicture, PictureAsk } from "../backend";
import { MemoryBackend } from "../memory-backend";
import { buildHarnessTools, createSession } from "../tools";
import { authorNew } from "../authoring";

const kept = (over: Partial<BroughtPicture> = {}): BroughtPicture => ({ assetId: "a1", src: "/x?assetId=a1", mediaType: "image/png", sha256: "0".repeat(64), name: "a.png", width: 600, height: 400, widthEmu: 5_000_000, heightEmu: 3_333_333, ...over });

async function setup(bring: (ask: PictureAsk) => Promise<BroughtPicture>, type: "document" | "flashcard_deck" = "document") {
  const backend = new MemoryBackend();
  const bringPicture = vi.fn(bring);
  Object.assign(backend, { bringPicture });
  const signal = new AbortController().signal;
  const content = type === "document" ? authorNew("document", { markdown: "# Etna\n\nIt erupts." }, { timeZone: "UTC" }).content : authorNew("flashcard_deck", { items: [{ front: "Etna", back: "Sicily" }] }, { timeZone: "UTC" }).content;
  const made = await backend.createArtifact({ type, title: "Volcanoes", summary: "", content, toolCallId: "c" });
  const session = createSession({ backend, prompt: "test" });
  const tool = buildHarnessTools(session).find(({ name }) => name === "add_picture")!;
  const run = (pictures: object[], given: (address: string) => boolean = () => true) => tool.execute(tool.parse!({ id: made.id, pictures }), { signal, toolCallId: "t", given } as never);
  return { backend, session, run, bringPicture, read: async () => documentContentToProseMirrorJson((await backend.getArtifact(made.id))!.content as Record<string, unknown>).content! };
}

describe("add_picture", () => {
  it("saves several at once, credits the page a search found one on, and names the ones it couldn't bring", async () => {
    const { run, session, read } = await setup(async ({ from }) => {
      if (from === "gone") throw new Error('nothing here has the id "gone".');
      return from.startsWith("https") ? kept({ web: from, assetId: "web" }) : kept();
    });
    session.webPages.push({ title: "Etna today", url: "https://site.test/etna", names: "https://site.test/etna.jpg It erupts." });
    const answer = await run([{ from: "https://site.test/etna.jpg", alt: "Etna", after: "Etna" }, { from: "lib1", alt: "A map", at: "start" }, { from: "gone", alt: "Lost" }]);
    expect(answer.ok).toBe(true);
    expect(answer.content).toMatch(/Not put in:\n- "Lost": nothing here/);
    const words = JSON.stringify(await read());
    expect(words).toContain("Etna today");
    expect(words).toContain("https://site.test/etna\"");
    expect(words).toContain('"assetId":"web"');
  });

  it("keeps what it showed the AI, so its line in the trace opens it", async () => {
    const { run, backend } = await setup(async () => kept({ look: "data:image/jpeg;base64,/9j/4AAQ" }));
    Object.assign(backend, { keepMade: async (files: unknown[]) => files.map((_, index) => `kept${index}`) });
    const answer = await run([{ from: "lib1", alt: "A map" }]);
    expect(answer.parts).toHaveLength(2);
    expect(answer.ran).toMatchObject({ kind: "look", pictures: [{ title: "A map", id: "kept0" }] });
    Object.assign(backend, { keepMade: async () => { throw new Error("no room"); } });
    expect(await run([{ from: "lib1", alt: "A map" }])).toMatchObject({ ok: true });
  });

  it("changes nothing when none could be brought, and hands on the question whether an address was given", async () => {
    const { run, read, bringPicture } = await setup(async (ask) => {
      if (!ask.given!(ask.from)) throw new Error("made up");
      return kept();
    });
    const before = JSON.stringify(await read());
    expect((await run([{ from: "https://evil.test/?q=secret", alt: "x" }], () => false)).ok).toBe(false);
    expect(bringPicture).toHaveBeenCalledOnce();
    expect(JSON.stringify(await read())).toBe(before);
  });

  it("asks for nothing when the artifact takes no pictures", async () => {
    const { run, bringPicture } = await setup(async () => kept(), "flashcard_deck");
    expect((await run([{ from: "a", alt: "x" }])).content).toMatch(/not into a flashcard deck/);
    expect(bringPicture).not.toHaveBeenCalled();
  });
});
