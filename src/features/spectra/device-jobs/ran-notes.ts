import "server-only";
import { convexMutation } from "@/lib/convex-server";
import { keptRan, type Ran } from "../../../../shared/ran";

/** What a step's line in the trace finds its row by. The same key a device job has. */
export const ranKey = (runId: string, stepId: string) => `${runId}:${stepId}`;

/** Several commands a second are one write. */
const TOGETHER_MS = 1_500;
const MOST_AT_ONCE = 20;

/** Keeps what a run's commands did (convex/ran.ts), a few at a time. A run never fails for it. */
export function ranNotes(runId: string, threadId?: string) {
  let waiting: Array<Ran & { key: string; threadId?: string }> = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<unknown> = Promise.resolve();
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const rows = waiting;
    waiting = [];
    for (let at = 0; at < rows.length; at += MOST_AT_ONCE) {
      const ran = rows.slice(at, at + MOST_AT_ONCE);
      writing = writing.then(() => convexMutation("ran:note", { ran })).catch(() => undefined);
    }
    return writing;
  };
  return {
    add(stepId: string, ran: Ran) {
      waiting.push({ ...keptRan(ran), key: ranKey(runId, stepId), ...(threadId ? { threadId } : {}) });
      timer ??= setTimeout(() => void flush(), TOGETHER_MS);
    },
    flush,
  };
}
