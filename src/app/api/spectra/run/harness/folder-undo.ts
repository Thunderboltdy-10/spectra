import { askComputer } from "@/features/spectra/code/github-server";
import { runLog } from "@/features/spectra/ai/run-log";
import type { ResultAction } from "./contract";
import { query } from "./io";

/*
 * What a reply changed in a code project's folder. The computer keeps a picture
 * of the folder from before and after each message, by thread, so a reply that
 * can be taken back there has an Undo that points at its thread.
 */

/** `goAhead`: what the computer knows the person's words by (code/go-ahead.ts). Looking needs none. */
type Whose = { actorClerkId: string; goAhead?: string };
type Taken = { back: string[]; left: string[]; known: boolean };

async function ask<T>({ actorClerkId, goAhead }: Whose, with_: { threadId: string; messageId: string; look?: true }, timeoutMs: number) {
  const [me, computer] = await Promise.all([
    query<unknown & object, { accountId?: unknown } | null>("identity:me", { actorClerkId }),
    query<unknown & object, string | null>("agentSessions:computerOf", { actorClerkId, threadId: with_.threadId }),
  ]);
  if (!me?.accountId) throw new Error("Your account couldn't be read. Try again.");
  return await askComputer<T>({ accountId: String(me.accountId), ...(goAhead ? { goAhead } : {}) }, { do: "undo", ...with_ }, timeoutMs, computer, Boolean(computer));
}

export const undoOf = (runId: string, folderOf?: string): ResultAction =>
  ({ key: "revert", label: "Undo this run", ...(folderOf ? { targetType: "thread" as const, targetId: folderOf } : { targetType: "run" as const, targetId: runId }) });

/** The thread whose folder this run's Undo also takes back. */
export const folderOf = (cards: ReadonlyArray<{ actions: ReadonlyArray<{ key: string; targetType?: string; targetId?: string }> }>) =>
  cards.flatMap((card) => card.actions).find((action) => action.key === "revert" && action.targetType === "thread")?.targetId;

/** Whether the run left any file other than it found it. A computer that doesn't answer has nothing to offer now. */
export async function changedFiles(actorClerkId: string, threadId: string, runId: string) {
  const got = await ask<Taken>({ actorClerkId }, { threadId, messageId: runId, look: true }, 12_000).catch((error: unknown) => {
    runLog().warn("spectra.harness.folder_changes", { error: error instanceof Error ? error.message : String(error) });
    return null;
  });
  return Boolean(got?.known && got.back.length);
}

export const takeBackFiles = (whose: Whose, threadId: string, runId: string) => ask<Taken>(whose, { threadId, messageId: runId }, 60_000);

/** The computer that answered never saw this reply, or keeps nothing from before it any more. */
export const FILES_STAY = "The project's files stay as they are: the computer that answered has nothing from before this reply.";

const named = (paths: string[]) => (paths.length > 6 ? `${paths.slice(0, 5).join(", ")} and ${paths.length - 5} more` : paths.length > 1 ? `${paths.slice(0, -1).join(", ")} and ${paths.at(-1)}` : paths[0]!);

export const leftLine = (left: string[]) => (left.length ? `Changed since, so left as ${left.length === 1 ? "it is" : "they are"}: ${named(left)}.` : "");
