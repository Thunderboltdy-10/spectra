import { traceEvent } from "./run-trace";
import type { Answerable, ChainedCaller } from "./who-answers";
import { LimitReachedError } from "./types";

/*
 * A limit that isn't there, to see on a developer's own computer what a real
 * one does (docs/ai/HARNESS.md, "When a limit is reached"). It is read from
 * .spectra-local/limits.json, which is never in git, and only while
 * the app runs in development: a production build has none of this.
 *
 *   { "in": ["<chat id>"], "of": ["haiku"], "until": 1798560000000, "after": 200, "whole": false }
 *
 * `in`: only these chats, so nobody else at this computer runs into it. `of`: families, or "spectra". `after`: how many letters it still writes in a
 * reply; 0 refuses at once. `until`: in milliseconds; past it nothing happens.
 */

type Pretended = { in: string[]; of: string[]; until: number; after?: number; whole?: boolean };

const PLACE = ".spectra-local/limits.json";

function readPretended(now: number): Pretended | null {
  if (process.env.NODE_ENV !== "development") return null;
  try {
    const read = JSON.parse(process.getBuiltinModule("node:fs").readFileSync(PLACE, "utf8")) as Partial<Pretended>;
    return Array.isArray(read.in) && Array.isArray(read.of) && typeof read.until === "number" && read.until > now ? (read as Pretended) : null;
  } catch {
    return null;
  }
}

/** The same caller, which runs into the pretended limit where there is one. `stop` ends what its program is still saying. */
export function pretendingLimits(who: Answerable, caller: ChainedCaller, chat: string | undefined, stop: () => Promise<void> | undefined, read: (now: number) => Pretended | null = readPretended): ChainedCaller {
  if (process.env.NODE_ENV === "production" || !chat) return caller;
  let now = who;
  const pretending: ChainedCaller = async (input) => {
    const limit = read(Date.now());
    if (!limit?.in.includes(chat) || !limit.of.includes(now.family ?? now.maker)) return caller(input);
    const refused = () => new LimitReachedError(`${now.name}: usage limit, pretended`, limit.until, undefined, limit.whole === true);
    traceEvent("runtime.pretended_limit", { of: now.family ?? now.maker, after: limit.after ?? 0 });
    let left = limit.after ?? 0;
    if (!left) throw refused();
    const cut = new AbortController();
    const signal = AbortSignal.any([input.signal, cut.signal]);
    try {
      return await caller({
        ...input,
        signal,
        onText: (delta) => {
          if (cut.signal.aborted) return;
          input.onText(delta.slice(0, left));
          left -= delta.length;
          if (left <= 0) cut.abort();
        },
      });
    } catch (error) {
      if (!cut.signal.aborted || input.signal.aborted) throw error;
      await stop();
      throw refused();
    }
  };
  pretending.dispose = () => caller.dispose?.();
  if (caller.use)
    pretending.use = (next) => {
      now = next;
      caller.use!(next);
    };
  return pretending;
}
