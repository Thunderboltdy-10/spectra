import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AfarLine, awayWords, type LinePhase } from "../afar/line";
import { projectAsked } from "../protocol";

/** What the hub gives this page: a socket the test speaks for. */
class Socket {
  sent: string[] = [];
  shut = false;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  send = (words: string) => void this.sent.push(words);
  close = () => void (this.shut = true);
  says = (words: object) => this.onmessage?.({ data: JSON.stringify(words) });
  ends = (code: number) => this.onclose?.({ code });
}
const settle = () => vi.advanceTimersByTimeAsync(0);
let dialed: Socket[];
const line = (proof: string | null = null) => {
  const made = new AfarLine("pc", {
    dial: async () => {
      const socket = new Socket();
      dialed.push(socket);
      return socket as unknown as WebSocket;
    },
    prove: async () => proof as never,
    keepFresh: () => () => {},
  });
  const phases: LinePhase[] = [];
  made.onPhase = (phase) => phases.push(phase);
  return { made, phases };
};
beforeEach(() => {
  dialed = [];
  vi.useFakeTimers();
});
afterEach(() => void vi.useRealTimers());

describe("the line to another computer", () => {
  it("asks once it is up, and proves the device first", async () => {
    const { made } = line("proof");
    const answer = made.ask("state" as never, 1_000).catch((error: Error) => error.message);
    await settle();
    expect(dialed[0].sent).toEqual([]);
    dialed[0].says({ is: "hello", nonce: "n" });
    await settle();
    expect(dialed[0].sent.map((words) => JSON.parse(words))).toEqual([{ prove: "proof" }, { id: 1, ask: "state" }]);
    dialed[0].says({ id: 1, result: { projects: [] } });
    expect(await answer).toEqual({ projects: [] });
  });

  it.each([[4404, "off"], [4408, "asleep"], [4426, "old"]] as const)("says at once why it can't, and can be asked to try again (%i)", async (code, phase) => {
    const { made } = line();
    made.follow();
    const asked = made.ask({}, 1_000).catch((error: Error) => error.message);
    await settle();
    dialed[0].ends(code);
    expect(made.phase).toBe(phase);
    expect(await asked).toBe(awayWords(phase));
    expect(dialed).toHaveLength(1);
    made.retry();
    await settle();
    expect(dialed).toHaveLength(2);
  });

  it("looks a few times whether the computer woke, without a word, and then no more", async () => {
    const { made, phases } = line();
    made.follow();
    await settle();
    dialed[0].ends(4408);
    for (const [at, wait] of [8_000, 15_000, 30_000, 60_000, 120_000, 240_000].entries()) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(dialed).toHaveLength(at + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(dialed).toHaveLength(at + 2);
      dialed[at + 1].ends(at % 2 ? 1006 : 4408);
    }
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(dialed).toHaveLength(7);
    expect(phases).toEqual(["asleep"]);
  });

  it("is up again soon after the computer woke, and says so when asked while it looks", async () => {
    const { made, phases } = line();
    made.follow();
    await settle();
    dialed[0].ends(4408);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(dialed).toHaveLength(2);
    made.retry();
    expect(made.phase).toBe("joining");
    dialed[1].says({ is: "hello", nonce: "n" });
    await settle();
    expect(phases).toEqual(["asleep", "joining", "ready"]);
  });

  it("doesn't look again for an old version", async () => {
    line().made.follow();
    await settle();
    dialed[0].ends(4426);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(dialed).toHaveLength(1);
  });

  it("tries a line that broke three times more, and then stops", async () => {
    const { made } = line();
    made.follow();
    for (let n = 0; n < 4; n += 1) {
      await settle();
      expect(dialed).toHaveLength(n + 1);
      dialed[n].ends(1006);
      expect(made.phase).toBe(n < 3 ? "joining" : "lost");
      await vi.advanceTimersByTimeAsync(5_000);
    }
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(dialed).toHaveLength(4);
  });

  it("takes a computer that says nothing for one that sleeps", async () => {
    const { made } = line();
    made.follow();
    await vi.advanceTimersByTimeAsync(14_000);
    expect(made.phase).toBe("asleep");
    expect(dialed[0].shut).toBe(true);
  });

  it("isn't left open when no page needs it", async () => {
    const { made } = line();
    const leave = made.follow();
    await settle();
    dialed[0].says({ is: "hello", nonce: "n" });
    await settle();
    expect(made.phase).toBe("ready");
    leave();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(dialed[0].shut).toBe(true);
  });
});

describe("being let in there", () => {
  const up = async (proof: string | null = "proof") => {
    const { made } = line(proof);
    const told: boolean[] = [];
    made.onTrusted = (trusted) => told.push(trusted);
    made.follow();
    await settle();
    dialed[0].says({ is: "hello", nonce: "n" });
    await settle();
    return { made, told };
  };

  it("isn't known before the computer says it, and is said once", async () => {
    const { made, told } = await up();
    expect(made.trusted).toBeNull();
    dialed[0].says({ is: "device", trusted: false });
    dialed[0].says({ is: "device", trusted: false });
    expect(told).toEqual([false]);
    const yes = made.letIn("iPhone", 1_000);
    await settle();
    expect(JSON.parse(dialed[0].sent.at(-1)!)).toEqual({ id: 1, ask: { do: "trust", name: "iPhone" } });
    dialed[0].says({ id: 1, result: { trusted: true } });
    expect(await yes).toBe(true);
    expect(told).toEqual([false, true]);
  });

  it("ends when the computer asks for it again, and a browser that keeps no key never is", async () => {
    const { made, told } = await up();
    dialed[0].says({ is: "device", trusted: true });
    const asked = made.ask({ do: "go-ahead" }, 1_000);
    await settle();
    dialed[0].says({ id: 1, result: { needs: "trust" } });
    await asked;
    expect(told).toEqual([true, false]);
    dialed = [];
    expect((await up(null)).told).toEqual([false]);
  });
});

it("finds the project in every way a question can name it", () => {
  for (const input of [{ projectId: "p" }, { place: { projectId: "p", copyId: "c" } }, { at: { project: "p" } }, { at: { copy: { projectId: "p", copyId: "c" } } }, { ask: { do: "repo", place: { projectId: "p" } } }])
    expect(projectAsked(input)).toBe("p");
  expect(projectAsked({ terminal: "t" })).toBeUndefined();
});
