import { describe, expect, it, vi } from "vitest";
import { readArtifactResponse } from "../data/api";

describe("reading a work", () => {
  it("shares a read already on its way, and asks again once it has returned", async () => {
    let finish!: (response: Response) => void;
    const request = vi.fn(() => new Promise<Response>((resolve) => (finish = resolve)));
    const first = readArtifactResponse("a1", undefined, request);
    const second = readArtifactResponse("a1", undefined, request);
    expect(request).toHaveBeenCalledTimes(1);
    finish(new Response(JSON.stringify({ artifact: { _id: "a1" } })));
    expect(await (await first).json()).toEqual({ artifact: { _id: "a1" } });
    expect(await (await second).json()).toEqual({ artifact: { _id: "a1" } });
    void readArtifactResponse("a1", undefined, request);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("lets one reader stop without stopping the others", async () => {
    let finish!: (response: Response) => void;
    const request = vi.fn(() => new Promise<Response>((resolve) => (finish = resolve)));
    const stop = new AbortController();
    const stopped = readArtifactResponse("b1", stop.signal, request);
    const kept = readArtifactResponse("b1", undefined, request);
    stop.abort();
    await expect(stopped).rejects.toBeDefined();
    finish(new Response("{}"));
    expect((await kept).ok).toBe(true);
  });
});
