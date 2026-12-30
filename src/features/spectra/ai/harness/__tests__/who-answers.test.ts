import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModelCaller } from "../loop";
import { LimitReachedError, ProviderUnavailableError, type HarnessMessage, type ModelTurn } from "../types";
import { answerChain, awayReason, orderOf, RuntimeOrderExhaustedError, SPECTRA, withinReach, type Answerable, type ChainedCaller } from "../who-answers";

/*
 * Who goes on when one can't: one quiet second try, a limit at once, nothing
 * said or done twice, and nobody who isn't in the person's order.
 */

const opus: Answerable = { maker: "claude", model: "opus", family: "opus", name: "Opus 5.6" };
const sonnet: Answerable = { maker: "claude", model: "sonnet", family: "sonnet", name: "Sonnet 5.6" };
const haiku: Answerable = { maker: "claude", model: "haiku", family: "haiku", name: "Haiku 5.5" };
const sol: Answerable = { maker: "codex", model: "gpt-6.2-sol", family: "sol", name: "GPT-6.2 Sol" };

const request = (messages: HarnessMessage[] = [{ role: "user", content: "hi" }]) =>
  ({ messages, tools: [], toolChoice: "auto", signal: new AbortController().signal, onText: vi.fn(), onRetry: vi.fn() }) as unknown as Parameters<ModelCaller>[0] & { onText: ReturnType<typeof vi.fn>; onRetry: ReturnType<typeof vi.fn> };

type Step = string | Error | { writes: string; then: Error };
/** Each model answers by its script; what each was asked and by which caller is noted. */
function play(script: Record<string, Step[]>, options: { together?: boolean } = {}) {
  const asked: string[] = [];
  const made: string[] = [];
  const disposed: string[] = [];
  const make = (first: Answerable): ChainedCaller => {
    let who = first;
    made.push(who.name);
    const caller: ChainedCaller = async (input): Promise<ModelTurn> => {
      asked.push(who.name);
      const step = script[who.name]?.shift() ?? new Error(`${who.name} has nothing left to say`);
      if (typeof step === "string") return { text: step, toolCalls: [] };
      if (step instanceof Error) throw step;
      input.onText(step.writes);
      throw step.then;
    };
    caller.dispose = () => void disposed.push(who.name);
    if (options.together !== false && who.maker !== "spectra") caller.use = (next) => void (who = next);
    return caller;
  };
  return { make, asked, made, disposed };
}
const chainOf = (order: Answerable[], script: Record<string, Step[]>, more: Partial<Parameters<typeof answerChain>[1]> & { together?: boolean } = {}) => {
  const played = play(script, more);
  const moves: Array<[string, string, string, number | undefined]> = [];
  const spent: Array<[string, boolean]> = [];
  const call = answerChain(order, {
    make: played.make,
    onMove: (from, to, why) => moves.push([from.name, to.name, why.reason ?? why.is, why.until]),
    onSpent: (who, _until, whole) => spent.push([who.name, whole]),
    retryDelayMs: 0,
    ...more,
  });
  return { ...played, call, moves, spent };
};

const silent = () => new ProviderUnavailableError("The AI session stopped responding.");
const unreachable = () => new ProviderUnavailableError("Bridge can't be reached.");
const limit = (until?: number) => new LimitReachedError("Claude Code hit its usage limit.", until);

afterEach(() => vi.unstubAllEnvs());

describe("when one can't answer", () => {
  it("is asked a second time on a fresh session, saying nothing", async () => {
    const run = chainOf([sol, SPECTRA], { [sol.name]: [silent(), "whole answer"] });
    await expect(run.call(request())).resolves.toMatchObject({ text: "whole answer" });
    expect(run.made).toEqual([sol.name, sol.name]);
    expect(run.disposed).toEqual([sol.name]);
    expect(run.moves).toEqual([]);
  });

  it("the next in the order goes on, not a weaker one of the same maker, and stays", async () => {
    const run = chainOf([opus, sonnet, sol], { [opus.name]: [unreachable(), unreachable()], [sol.name]: ["one", "two"] });
    await expect(run.call(request())).resolves.toMatchObject({ text: "one" });
    await run.call(request());
    expect(run.asked).toEqual([opus.name, opus.name, sol.name, sol.name]);
    expect(run.moves).toEqual([[opus.name, sol.name, "Spectra for desktop can't be reached", undefined]]);
    expect(run.call.who()).toBe(sol);
  });

  it("a model the plan doesn't have gives way to the next of the same maker", async () => {
    const run = chainOf([opus, sonnet, SPECTRA], { [opus.name]: [new ProviderUnavailableError("Claude Code doesn't have that model.")], [sonnet.name]: ["here"] });
    await run.call(request());
    expect(run.moves).toEqual([[opus.name, sonnet.name, "Your plan doesn't have Opus 5.6", undefined]]);
  });

  it("the run ends in a sentence when nobody is left, and never reaches Spectra AI unasked", async () => {
    const run = chainOf([sol], { [sol.name]: [silent(), silent()] });
    const failure = await run.call(request()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(RuntimeOrderExhaustedError);
    expect((failure as Error).message).toBe("Codex stopped responding, and you've chosen not to use anything else. What was done so far is saved.");
    expect((failure as RuntimeOrderExhaustedError).waits).toBeUndefined();
  });

  it("goes on although tearing down the dead session throws", async () => {
    const run = chainOf([sol, SPECTRA], { [sol.name]: [silent(), silent()], [SPECTRA.name]: ["from Spectra AI"] });
    const call = answerChain([sol, SPECTRA], { make: (who) => Object.assign(run.make(who), { dispose: () => { throw new Error("closed"); } }), retryDelayMs: 0 });
    await expect(call(request())).resolves.toMatchObject({ text: "from Spectra AI" });
  });

  it("nothing more happens once the person stopped the run", async () => {
    const controller = new AbortController();
    const call = answerChain([sol, SPECTRA], { make: () => async () => { controller.abort(); throw new Error("aborted"); } });
    await expect(call({ ...request(), signal: controller.signal })).rejects.toThrow("aborted");
  });

  it("one forced for a deployment is alone", async () => {
    vi.stubEnv("SPECTRA_AI_RUNTIME", "codex");
    expect(orderOf({ provider: "claude" })).toEqual([{ maker: "codex", name: "Codex" }]);
    const run = chainOf([sol, SPECTRA], { [sol.name]: [unreachable()] });
    await expect(run.call(request())).rejects.toThrow("Bridge can't be reached.");
    expect(run.asked).toEqual([sol.name]);
  });
});

describe("a limit", () => {
  it("goes on at once with the next of the same maker, in the same conversation", async () => {
    const run = chainOf([opus, sonnet, SPECTRA], { [opus.name]: [limit(5_000)], [sonnet.name]: ["on"] });
    await expect(run.call(request())).resolves.toMatchObject({ text: "on" });
    expect(run.made).toEqual([opus.name]);
    expect(run.disposed).toEqual([]);
    expect(run.moves).toEqual([[opus.name, sonnet.name, "limit", 5_000]]);
    expect(run.spent).toEqual([[opus.name, false]]);
  });

  it("two refused until the same moment are the whole plan: the others of that maker aren't asked", async () => {
    const run = chainOf([opus, sonnet, haiku, SPECTRA], { [opus.name]: [limit(900_000)], [sonnet.name]: [limit(900_000)], [SPECTRA.name]: ["from Spectra AI"] });
    await run.call(request());
    expect(run.asked).toEqual([opus.name, sonnet.name, SPECTRA.name]);
    expect(run.spent).toEqual([[opus.name, false], [sonnet.name, true]]);
  });

  it("two with different ends are two limits", async () => {
    const run = chainOf([opus, sonnet, haiku], { [opus.name]: [limit(9_000_000)], [sonnet.name]: [limit(1_000_000)], [haiku.name]: ["still here"] });
    await expect(run.call(request())).resolves.toMatchObject({ text: "still here" });
  });

  it("nobody left says who answers again first, those skipped before the run included", async () => {
    const run = chainOf([opus], { [opus.name]: [limit(9_000)] }, { skipped: [{ who: sol, until: 4_000 }] });
    const failure = (await run.call(request()).catch((error: unknown) => error)) as RuntimeOrderExhaustedError;
    expect(failure.waits).toEqual({ who: sol, until: 4_000 });
    const none = (await answerChain([], { make: run.make, skipped: [{ who: opus, until: 7_000 }] })(request()).catch((error: unknown) => error)) as RuntimeOrderExhaustedError;
    expect(none.message).toMatch(/^Opus 5\.6 is used up for now/);
    expect(none.waits).toEqual({ who: opus, until: 7_000 });
  });

  it("an older desktop app's words for it count the same", async () => {
    const run = chainOf([sol, SPECTRA], { [sol.name]: [new ProviderUnavailableError("You've hit your usage limit.")], [SPECTRA.name]: ["on"] });
    await run.call(request());
    expect(run.asked).toEqual([sol.name, SPECTRA.name]);
  });
});

describe("nothing is said or done twice", () => {
  it("what was written stays written, and the next one is told to go on", async () => {
    const run = chainOf([opus, sonnet], { [opus.name]: [{ writes: "Half a sente", then: limit(1) }], [sonnet.name]: ["nce."] });
    const input = request();
    await expect(run.call(input)).resolves.toMatchObject({ text: "Half a sente", brokeOff: true, goesOn: true });
    expect(input.onRetry).not.toHaveBeenCalled();
    await expect(run.call(request())).resolves.toMatchObject({ text: "nce." });
  });

  it("what was done on the computer goes with it", async () => {
    const done = Object.assign(limit(1), { did: ["Ran npm test: worked"] });
    const run = chainOf([opus, SPECTRA], { [opus.name]: [done] });
    await expect(run.call(request())).resolves.toMatchObject({ text: "", brokeOff: true, did: ["Ran npm test: worked"] });
  });

  it("another maker taking over midway is told where the run stands", async () => {
    const run = chainOf([opus, SPECTRA], { [opus.name]: [limit(1)], [SPECTRA.name]: ["on"] });
    const midway: HarnessMessage[] = [{ role: "system", content: "now" }, { role: "user", content: "hi" }, { role: "assistant", content: "Reading." }];
    await expect(run.call(request(midway))).resolves.toMatchObject({ brokeOff: true });
    await expect(run.call(request(midway))).resolves.toMatchObject({ text: "on" });
  });

  it("with nobody left the words are kept first, and then the run ends", async () => {
    const run = chainOf([opus], { [opus.name]: [{ writes: "So far", then: limit(8) }] });
    await expect(run.call(request())).resolves.toMatchObject({ text: "So far", brokeOff: true });
    await expect(run.call(request())).rejects.toBeInstanceOf(RuntimeOrderExhaustedError);
  });
});

describe("a send to a program this computer can't reach", () => {
  it("starts at the next in the order and knows why", () => {
    const { order, away } = withinReach([opus, sonnet, sol, SPECTRA], [{ runtime: "claude", state: "signed-out" }]);
    expect(order).toEqual([sol, SPECTRA]);
    expect(away(opus)).toEqual({ is: "away", reason: "Claude Code isn't logged in on this computer" });
    expect(away(sol)).toBeUndefined();
  });

  it("is made all the same when nothing else is left", () => {
    expect(withinReach([sol], [{ runtime: "codex", state: "no-bridge" }]).order).toEqual([sol]);
    expect(withinReach([sol, SPECTRA]).order).toEqual([sol, SPECTRA]);
  });

  it.each([
    [sol, "The AI session stopped responding.", "Codex stopped responding"],
    [opus, "Log in to Claude Code on this computer to use it in Spectra.", "Claude Code isn't logged in on this computer"],
    [sol, "Codex isn't installed on this computer.", "Codex isn't installed on this computer"],
    [opus, "Could not reach the Bridge relay for claude.", "Spectra for desktop can't be reached"],
    [opus, "Bridge isn't connected on your computer.", "Spectra for desktop isn't connected to your account right now"],
    [opus, "DEVICE_STORE_UNAVAILABLE: Bridge on this computer is connected to a different Spectra account. Reconnect it in Devices.", "Spectra for desktop is with another account on this computer"],
    [sol, "DEVICE_STORE_UNAVAILABLE: Spectra for desktop isn't running on this computer.", "Spectra for desktop isn't running"],
  ])("says why in plain words", (who, said, words) => expect(awayReason(who, said)).toBe(words));
});
