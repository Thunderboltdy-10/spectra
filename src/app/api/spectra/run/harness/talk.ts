import { backendFor } from "@/features/spectra/ai/harness/backends";
import type { TalkPort } from "@/features/spectra/ai/harness/spectra-caller";
import { openTalk, type KeptPiece } from "@/features/spectra/ai/harness/talk-store";
import { withinHandover } from "@/features/spectra/ai/harness/handover";
import type { HarnessMessage } from "@/features/spectra/ai/harness/types";
import type { ThreadHistory } from "./environment";
import { mutate, query } from "./io";

/** From here on every token costs five times as much (shared/ai-price.ts). */
const LONG = 100_000;
/** The maker keeps the start of a request this long; after that all of it is read, and paid for, anew. */
const REMEMBERED_MS = 5 * 60_000;

/** What it missed while others answered is told within the handover's budget (handover.ts). */
const MISSED_TOKENS = 60_000;

/** What was said in the chat after the run its talk heard last, whoever answered. Null when that run isn't there any more. */
function saidAfter(history: ThreadHistory, run: string): HarnessMessage[] | null {
  const said = history.told ?? history.unfolded;
  const last = said.findLastIndex((message) => message.runId === run);
  return last < 0 ? null : withinHandover(said.slice(last + 1), MISSED_TOKENS).map(({ role, content }) => ({ role, content }) as HarnessMessage);
}

/** The thread's conversation with Spectra AI as its model was sent it, and where what this run adds is kept. */
export async function talkPort(of: { actorClerkId: string; threadId?: string; runId: string; mode: "start" | "resume" | "retry" }, history: Promise<ThreadHistory>): Promise<TalkPort | undefined> {
  const { actorClerkId, threadId, runId } = of;
  // Without the first model there is nothing to go on with, and nothing is read for it.
  if (!threadId || backendFor("answer") !== "anthropic") return undefined;
  const [{ talk, save }, told] = await Promise.all([
    openTalk(threadId, {
      load: () => query<Record<string, unknown>, KeptPiece[]>("spectraTalks:load", { actorClerkId, threadId }),
      save: (after, pieces) => mutate<Record<string, unknown>, { kept: boolean }>("spectraTalks:save", { actorClerkId, threadId, runId, after, pieces }),
    }),
    history,
  ]);
  if (!talk) return { kept: null, since: null, save };
  // A run that goes on has its own transcript: the talk helps only when this run is in it.
  if (of.mode !== "start") return { kept: talk.run === runId ? talk : null, since: null, save };
  // Reading all of a long one anew costs more than its reasoning is worth: the thread's own words are much shorter.
  if ((talk.tokens ?? 0) > LONG && Date.now() - (told.unfolded.at(-1)?.createdAt ?? 0) > REMEMBERED_MS) return { kept: null, since: null, save };
  return { kept: talk, since: saidAfter(told, talk.run), save };
}
