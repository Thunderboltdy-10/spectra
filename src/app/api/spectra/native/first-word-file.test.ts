import { beforeEach, expect, it, vi } from "vitest";

/*
 * A document made in Spectra gets its first Word file from whoever asks first:
 * a folder syncing, a card drawing its page. Two asking at once must end with
 * one file, never with "two versions" of a page nobody changed.
 */

type Truth = { hash: string; nativeFormat: string; bytes: number; mediaType: string };
const world = vi.hoisted(() => ({
  sequence: 1,
  artifact: {} as { title: string; blueprintKey: string; nativeFormat?: string; content: Record<string, unknown> },
  file: null as { hash: string } | null,
  ties: 0,
  attaches: [] as Array<Record<string, unknown>>,
  /** A second passes between the live page taking a file and that file being kept. */
  keeping: 0,
}));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/convex-server", () => ({
  checkpointArtifactDurableContent: vi.fn(async () => undefined),
  convexQuery: vi.fn(async (name: string) => (name === "spectraArtifacts:get" ? structuredClone(world.artifact) : null)),
  convexMutation: vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "replicas:attachPortablePayload") {
      await pause(world.keeping);
      if (args.firstWordFile && world.artifact.nativeFormat) return { state: "already-made" };
      world.attaches.push(args);
      world.file = { hash: String(args.contentHash) };
      return { state: "attached" };
    }
    if (name === "replicas:activateLens") {
      if (world.file?.hash !== args.payloadHash) throw new Error("LENS_BASE_PAYLOAD_CHANGED");
      world.artifact.nativeFormat = "docx";
    }
    return {};
  }),
}));
vi.mock("@/features/spectra/lenses/native-payload-server", () => ({
  ensureImportedNativePayload: vi.fn(),
  uploadNativePayload: vi.fn(async (_work: string, _bytes: Uint8Array, hash: string) => ({ payloadRef: `ref-${hash}` })),
  fetchVerifiedNativePayload: vi.fn(async () => {
    if (!world.file) throw new Error("NATIVE_PAYLOAD_UNAVAILABLE");
    return { payload: new Uint8Array([1]), truth: { hash: world.file.hash, nativeFormat: "docx", bytes: 1, mediaType: "application/test" } satisfies Truth };
  }),
}));
vi.mock("@/lib/word-original-server", () => ({
  liveRoomOf: vi.fn(async () => ({ nextSequence: world.sequence })),
  tieLiveDocumentToWord: vi.fn(async (room: { nextSequence: number }, content: Record<string, unknown>) => {
    if (room.nextSequence !== world.sequence) return { state: "moved" };
    world.sequence += 1;
    world.ties += 1;
    world.artifact.content = content;
    return { state: "tied", content };
  }),
}));
const { GET } = await import("./route");

const FIGURE = '<svg viewBox="0 0 640 300" width="100%"><rect x="20" y="20" width="600" height="260" fill="var(--wash-blue)"/></svg>';
beforeEach(() => {
  Object.assign(world, { sequence: 1, file: null, ties: 0, attaches: [], keeping: 0, artifact: {
    title: "Cell membranes", blueprintKey: "document",
    content: { tiptap: { type: "doc", content: [
      { type: "paragraph", content: [{ type: "text", text: "Water passes through." }] },
      { type: "visual", attrs: { title: "The bilayer", html: FIGURE } },
    ] }, blocks: [] },
  } });
});
const ask = () => GET(new Request("https://example.test/api/spectra/native?artifactId=work1"));

it("gives two requests at once the same file", async () => {
  world.keeping = 400;
  const both = await Promise.all([ask(), ask()]);
  expect(both.map((response) => response.status)).toEqual([200, 200]);
  expect(new Set(both.map((response) => response.headers.get("etag"))).size).toBe(1);
  expect(world).toMatchObject({ ties: 1, attaches: [expect.objectContaining({ firstWordFile: true })] });
});

it("keeps a figure on the page as a picture, with its name under it", async () => {
  expect((await ask()).status).toBe(200);
  const blocks = world.artifact.content.blocks as Array<{ text: string; inlineContent: Array<Record<string, unknown>> }>;
  expect(blocks).toHaveLength(3);
  expect(blocks[1]!.inlineContent).toEqual([expect.objectContaining({ kind: "image", altText: "The bilayer", widthEmu: 5_731_510 })]);
  expect(blocks[2]!.text).toBe("The bilayer");
});
