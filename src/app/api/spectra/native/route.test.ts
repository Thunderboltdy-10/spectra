import { beforeEach, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({ query: vi.fn(), fetchPayload: vi.fn(), ensure: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/convex-server", () => ({ convexQuery: reads.query, convexMutation: vi.fn() }));
vi.mock("@/features/spectra/lenses/native-payload-server", () => ({
  ensureImportedNativePayload: reads.ensure,
  fetchVerifiedNativePayload: reads.fetchPayload,
}));
import { GET } from "./route";

const HASH = "a".repeat(64);
const ask = (query = "", headers: Record<string, string> = {}) =>
  GET(new Request(`https://example.test/api/spectra/native?artifactId=work1${query}`, { headers }));

beforeEach(() => {
  vi.clearAllMocks();
  reads.query.mockImplementation(async (name: string) =>
    name === "replicas:payloadForWork" ? { hash: HASH, bytes: 5_000 } : { title: "Deck", content: {}, blueprintKey: "slides" });
  reads.fetchPayload.mockResolvedValue({ payload: new Uint8Array([1, 2, 3]), truth: { hash: HASH, bytes: 3, nativeFormat: "pptx", mediaType: "application/test" } });
});

it("says a file the browser already holds is the same, without bringing its bytes", async () => {
  const response = await ask("", { "if-none-match": `"${HASH}"` });
  expect(response.status).toBe(304);
  expect(reads.fetchPayload).not.toHaveBeenCalled();
});

it("refuses a file larger than a card draws, before bringing its bytes", async () => {
  expect((await ask("&atMost=4000")).status).toBe(413);
  expect(reads.fetchPayload).not.toHaveBeenCalled();
});

it("sends the file with its tag when it changed or fits", async () => {
  const changed = await ask("", { "if-none-match": '"older"' });
  expect(changed.status).toBe(200);
  expect(changed.headers.get("etag")).toBe(`"${HASH}"`);
  expect(changed.headers.get("cache-control")).toBe("private, no-cache");
  expect((await ask("&atMost=6000")).status).toBe(200);
});
