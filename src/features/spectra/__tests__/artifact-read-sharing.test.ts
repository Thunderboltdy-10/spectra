import { afterEach, describe, expect, it, vi } from "vitest";
import { readArtifactAhead, readArtifactResponse, readArtifactTwice } from "../data/api";

afterEach(() => vi.useRealTimers());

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

  it("asks once more when the server or the connection failed, and only then", async () => {
    vi.useFakeTimers();
    const answers: Array<() => Promise<Response>> = [
      async () => new Response("{}", { status: 500 }), async () => new Response("{}"),
      async () => { throw new TypeError("Failed to fetch"); }, async () => new Response("{}"),
      async () => new Response("{}", { status: 404 }),
    ];
    const request = vi.fn(() => answers.shift()!());
    for (const [status, asked] of [[200, 2], [200, 4], [404, 5]]) {
      const read = readArtifactTwice("d1", undefined, request);
      await vi.runAllTimersAsync();
      expect((await read).status).toBe(status);
      expect(request).toHaveBeenCalledTimes(asked);
    }
  });

  it("opens with the answer asked for ahead, then goes to the server again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const request = vi.fn(async () => new Response(JSON.stringify({ artifact: { _id: "c1" } })));
    readArtifactAhead("c1", request);
    for (const reader of ["the tabs", "the page"]) expect(await (await readArtifactResponse("c1", undefined, request)).json(), reader).toEqual({ artifact: { _id: "c1" } });
    expect(request).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 600);
    await readArtifactResponse("c1", undefined, request);
    expect(request).toHaveBeenCalledTimes(2);
  });
});
