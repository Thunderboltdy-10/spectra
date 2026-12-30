import type { HelperRead, HelpersPort } from "@/features/spectra/ai/harness/backend";
import type { PendingInput } from "@/features/spectra/ai/harness/types";
import type { WorkUnitRead } from "../../../../../../convex/workUnits";
import { mutate, query } from "./io";

/*
 * A chat and its helpers on the server (convex/helpers.ts keeps the places,
 * the questions and the way back). A helper is an ordinary run in a
 * conversation of Spectra's own: Convex starts it on a worker of its own once
 * there is a place, so the chat never waits for it.
 */

type Helper = HelperRead & { threadId: string; runId?: string; executionId?: string; copyId?: string };
type HelperJob = {
  name: string;
  task: string;
  edits: Array<{ id: string; title: string }>;
  /** Its own copy of a code project. */
  copyId?: string;
  /** Who gave it the job, and what the person allowed there. */
  chat?: { threadId: string; title: string; allowed: string[] };
};

/** What a run's conversation belongs to and who helps in it, as the run needs it. `chat`: an ordinary thread. */
export type WorkChat =
  | { role: "main" | "earlier"; work: WorkUnitRead; helpers: Helper[]; earlier: Array<{ threadId: string; title: string }>; older?: boolean; lastMessageAt?: number }
  | { role: "chat"; work?: undefined; helpers: Helper[]; lastMessageAt?: number }
  | { role: "helper"; work?: WorkUnitRead; helper: HelperJob };

export const readWorkChat = (actorClerkId: string, threadId: string | undefined) =>
  threadId ? query<unknown & object, WorkChat | null>("workUnits:chatForRun", { actorClerkId, threadId }).catch(() => null) : Promise.resolve(null);

/** What was said in the chat before goes on, with the go-ahead it had. */
export const chatsOwn = (goAhead: string | undefined) => (goAhead ? { goAhead, letIn: "chat" } : {});

/** A run nobody sent from a page: a helper's job, the chat going on once one is back, or a schedule whose time came. */
export async function startRun(input: { actorClerkId: string; threadId: string; workspaceId?: string; prompt: string; key: string; timeZone: string; fromSpectra?: boolean; origin?: "schedule"; /** The chat's own, which goes on (convex/letIn.ts). */ goAhead?: string }) {
  const begun = await mutate<unknown & object, { runId: string; resultCardId: string; executionId: string; created: boolean }>("spectraRuns:beginRun", {
    actorClerkId: input.actorClerkId,
    sourceSurface: "chat",
    userPrompt: input.prompt,
    submissionKey: input.key,
    threadId: input.threadId,
    ...(input.fromSpectra ? { fromSpectra: true } : {}),
    ...chatsOwn(input.goAhead),
  });
  // Also when it was there already: its first try may have broken off before this, and one that is on takes no notice.
  await mutate("spectraRuns:scheduleExecution", {
    runId: begun.runId,
    resultCardId: begun.resultCardId,
    executionId: begun.executionId,
    payload: { mode: "start", prompt: input.prompt, surface: "chat", threadId: input.threadId, ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}), timeZone: input.timeZone, withAttachments: false, ...(input.origin ? { origin: input.origin } : {}) },
  });
}

type Next = { goAhead?: string } & ({ go: "start"; prompt: string; key: string; workspaceId?: string; timeZone: string } | { go: "answer"; runId: string; executionId: string; toolCallId: string; text: string; timeZone: string });

/** A helper that has its place begins, or goes on with the answer it was given. What fails here is tried again (helpers.begin). */
export async function helperBegins(actorClerkId: string, threadId: string, answer: (given: Extract<Next, { go: "answer" }>) => Promise<Response>) {
  const next = () => query<unknown & object, Next | null>("helpers:next", { actorClerkId, threadId });
  const job = await next();
  if (!job) return void (await mutate("helpers:letGo", { actorClerkId, threadId }));
  if (job.go === "start") await startRun({ actorClerkId, threadId, ...(job.workspaceId ? { workspaceId: job.workspaceId } : {}), prompt: job.prompt, key: job.key, timeZone: job.timeZone, ...(job.goAhead ? { goAhead: job.goAhead } : {}) });
  else {
    const answered = await answer(job);
    // Refused because it isn't open any more: somebody answered it in its own conversation, and it is on its way.
    if (!answered.ok && (await next())) throw new Error((await answered.text()).slice(0, 300));
    await answered.body?.cancel().catch(() => undefined);
  }
  await mutate("helpers:begun", { actorClerkId, threadId });
}

/** Helpers need workers of their own; without them a chat does everything itself. */
export const helpersCanRun = () => process.env.SPECTRA_TEST_INLINE_RUNS !== "1" && Boolean(process.env.SPECTRA_APP_URL?.trim());

export function helpersPort(run: { actorClerkId: string; runId: string; executionId: string; threadId: string; timeZone: string }, onAsked: () => void): HelpersPort {
  const { actorClerkId } = run;
  const mine = { actorClerkId, runId: run.runId, executionId: run.executionId };
  const read = async () => {
    const chat = await readWorkChat(actorClerkId, run.threadId);
    return chat && chat.role !== "helper" ? chat.helpers : [];
  };
  return {
    read,
    ask: async (job) => {
      const { name, came } = await mutate<unknown & object, { name: string; came: "joined" | "started" | "waits" }>("helpers:ask", { ...mine, ...job, timeZone: run.timeZone });
      onAsked();
      return { name, came };
    },
    answer: ({ name, text }) => mutate<unknown & object, "given" | "missing" | "not-asking" | "theirs">("helpers:answer", { ...mine, name, text }),
    stop: async (name) => {
      const helper = (await read()).find((each) => each.name.toLocaleLowerCase() === name.toLocaleLowerCase());
      if (!helper) return "missing";
      if (helper.state === "done" || helper.state === "stopped") return "resting";
      if (helper.state === "waiting" || !helper.runId) await mutate("helpers:letGo", { actorClerkId, threadId: helper.threadId });
      if (helper.runId && helper.executionId) await mutate("spectraRuns:stopRun", { actorClerkId, runId: helper.runId, executionId: helper.executionId });
      return "stopped";
    },
  };
}

/** Tells the chat its helper is back. What was to follow goes on there by itself. */
export const reportBack = (run: { actorClerkId: string; runId: string; executionId: string }, said: string, failed = false) =>
  mutate("helpers:report", { actorClerkId: run.actorClerkId, runId: run.runId, executionId: run.executionId, report: said, ...(failed ? { failed: true } : {}) });

/**
 * What a helper stopped for, in words for the chat that gave it the job. Leave
 * to do something is kept apart: that is the person's to give, never an AI's.
 */
export function helperAsks(pending: PendingInput): { kind: "question" | "permission"; question: string } {
  const leave = pending.kind === "approval" || (pending.toolName === "computer_ask" && !pending.parts?.length);
  const choices = (options: ReadonlyArray<{ label: string; description?: string }> | undefined) => (options ?? []).map((option) => `- ${option.label}${option.description ? `: ${option.description}` : ""}`);
  const parts = pending.parts ?? [];
  const alone = parts.length === 1 && parts[0]!.prompt === pending.question;
  return {
    kind: leave ? "permission" : "question",
    question: leave ? pending.question : [pending.question, ...choices(pending.options), ...parts.flatMap((part) => [...(alone ? [] : [part.prompt]), ...choices(part.options)])].join("\n"),
  };
}
