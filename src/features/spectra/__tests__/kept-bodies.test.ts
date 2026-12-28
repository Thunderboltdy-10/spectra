import { afterEach, beforeEach, expect, it, vi } from "vitest";

const asked = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../data/request", async (real) => ({ ...(await real<object>()), requestSpectra: asked.request }));

import { getSpectraArtifact } from "../data/api";
import { clearKeptBodies } from "../data/kept-bodies";

const said = (body: string, status = 200) => new Response(body, { status, headers: { "content-type": "application/json" } });
const askedFor = (call: number) => new URLSearchParams(String(asked.request.mock.calls[call]![0]).split("?")[1]);

beforeEach(() => asked.request.mockReset());
afterEach(() => clearKeptBodies());

it("sends the stamp of the copy it holds, and shows that copy when it still stands", async () => {
  asked.request.mockResolvedValueOnce(said('{"stamp":"s1","artifact":{"_id":"a","title":"One"}}')).mockResolvedValueOnce(said('{"stamp":"s1","same":true}'));
  await getSpectraArtifact("a");
  expect((await getSpectraArtifact("a")).artifact.title).toBe("One");
  expect(askedFor(0).get("have")).toBeNull();
  expect(askedFor(1).get("have")).toBe("s1");
});

it("shows what changed, and keeps nothing once it isn't theirs to read", async () => {
  asked.request
    .mockResolvedValueOnce(said('{"stamp":"s1","artifact":{"_id":"b","title":"One"}}'))
    .mockResolvedValueOnce(said('{"stamp":"s2","artifact":{"_id":"b","title":"Two"}}'))
    .mockResolvedValueOnce(said('{"error":{"code":"AUTH_RESOURCE_FORBIDDEN","message":"No"}}', 403))
    .mockResolvedValueOnce(said('{"stamp":"s2","artifact":{"_id":"b","title":"Two"}}'));
  await getSpectraArtifact("b");
  expect((await getSpectraArtifact("b")).artifact.title).toBe("Two");
  await expect(getSpectraArtifact("b")).rejects.toThrow();
  await getSpectraArtifact("b");
  expect(askedFor(3).get("have")).toBeNull();
});
