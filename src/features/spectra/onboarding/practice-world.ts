import type { SpectraMessage, SpectraResultCard, SpectraRun, SpectraRunTab, SpectraThread } from "../data/api";
import { forgetThreadRequests, invalidateSpectraCache } from "../data/api";
import { forgetPractice } from "../data/thread-cache";
import { spectraBus } from "../events";
import { practiceId, setPractice, setPracticeHelping } from "../data/practice";
import { clearRunTabs, refreshRunTabs } from "../island/run-tabs";
import { ndjsonStream } from "../showcase/showcase-transport";
import { PRACTICE_WORK, practiceReply, type PracticeReply } from "./practice-replies";

/*
 * The threads of Setup's practice (08), held on this page. It answers what
 * the island and its thread cards ask the account for, event by event as a
 * real run does, so nothing in the app draws a run differently here. The
 * work the island is shown with has its chat here too, with something said in
 * it before, and a helper that comes back to it. A run
 * that reads another AI's notes is a real one and goes through.
 */

type Kept = { run: SpectraRun; card: SpectraResultCard };

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const missing = () => json({ error: "This conversation isn't here." }, 404);

/** Words arrive a few at a time; a figure's markup in longer pieces, as it is drawn. */
function pieces(text: string) {
  const out: string[] = [];
  let drawn = false;
  for (const part of text.split(/(```)/)) {
    if (part === "```") {
      drawn = !drawn;
      out.push(part);
    } else if (drawn) for (let at = 0; at < part.length; at += 90) out.push(part.slice(at, at + 90));
    else {
      const words = part.split(/(?<=\s)/).filter(Boolean);
      for (let at = 0; at < words.length; at += 2) out.push(words.slice(at, at + 2).join(""));
    }
  }
  return out;
}

export class PracticeWorld {
  private count = 0;
  /** Its own ids each time: what an earlier practice left in this browser's memory isn't this one's. */
  private readonly key = Date.now().toString(36);
  private threads = new Map<string, SpectraThread>();
  private messages = new Map<string, SpectraMessage[]>();
  private runs = new Map<string, Kept>();
  private hidden = new Set<string>();
  private seen = new Set<string>();
  private stopped = new Set<string>();

  private work: string | null = null;

  /** `changed`: something came in without anyone asking (a helper is back), so what is on screen reads again. */
  constructor(private readonly changed: () => void = () => {}) {}

  /** The work the island is shown with: its chat is there, read, from two days ago. */
  withWork() {
    if (this.work) return { threadId: this.work, title: PRACTICE_WORK.title };
    const threadId = (this.work = practiceId(`thread-${this.key}-work`));
    const runId = practiceId(`run-${this.key}-work`);
    const at = Date.now() - 2 * 86_400_000;
    const reply: PracticeReply = { title: PRACTICE_WORK.title, steps: [], text: PRACTICE_WORK.before[1].content };
    this.begin(runId, threadId, PRACTICE_WORK.before[0].content, reply, at);
    this.finish(runId, threadId, reply, at + 40_000);
    this.seen.add(runId);
    return { threadId, title: PRACTICE_WORK.title };
  }

  /** What it answers; null leaves the request to the account. */
  answer = (url: URL, method: string, body: Record<string, unknown> | null, signal: AbortSignal | null): Response | null => {
    if (url.pathname === "/api/spectra/run") return body?.passport ? null : this.run(body ?? {}, signal);
    if (url.pathname !== "/api/spectra") return null;
    if (method === "GET") return this.read(url.searchParams);
    if (body?.action === "hideRunTab") this.hidden.add(String(body.runId));
    else if (body?.action === "markRunTabsSeen") for (const id of Array.isArray(body.runIds) ? body.runIds : []) this.seen.add(String(id));
    else return null;
    return json({ ok: true });
  };

  /** The demonstration is over: what it left finished asks for no one's attention. */
  readAll() {
    for (const id of this.runs.keys()) this.seen.add(id);
  }

  private read(params: URLSearchParams): Response | null {
    const threadId = params.get("threadId") ?? "";
    const runId = params.get("runId") ?? "";
    switch (params.get("action")) {
      case "runTabs":
        return json({ runTabs: this.tabs() });
      case "threads":
        return json({ threads: [...this.threads.values()].sort((a, b) => b.updatedAt - a.updatedAt), hasMore: false, nextCursor: null });
      case "thread": {
        // Words just sent: their thread is opened before it has an id of its own.
        if (threadId.startsWith("pending:")) return json(this.detail({ _id: threadId, title: "", origin: "chat", status: "active", createdAt: Date.now(), updatedAt: Date.now() }));
        const thread = this.threads.get(threadId);
        return thread ? json(this.detail(thread)) : missing();
      }
      case "threadMessages":
        return json({ messages: this.messages.get(threadId) ?? [], hasOlder: false });
      case "threadRunTrace": {
        const kept = this.runs.get(runId);
        return kept ? json({ run: kept.run, operations: [], cards: [kept.card], events: [], artifacts: [] }) : missing();
      }
      case "runDetail": {
        const kept = this.runs.get(runId);
        return kept ? json({ run: kept.run, cards: [kept.card], operations: [] }) : missing();
      }
      case "runEvents":
        return json({ events: [] });
      default:
        return null;
    }
  }

  private detail(thread: SpectraThread) {
    return {
      thread,
      messages: this.messages.get(thread._id) ?? [],
      traces: [...this.runs.values()].filter(({ run }) => run.threadId === thread._id && run.status !== "running").map(({ run, card }) => ({ run, operations: [], cards: [card], artifacts: [] })),
      viewerName: "",
      messagePage: { hasOlder: false },
      activeExecution: null,
    };
  }

  private tabs() {
    // One tab a thread, its newest run.
    const newest = new Map<string, Kept>();
    for (const kept of this.runs.values()) newest.set(kept.run.threadId!, kept);
    return [...newest.values()]
      .filter(({ run }) => !this.hidden.has(run._id))
      .sort((a, b) => b.run.updatedAt - a.run.updatedAt)
      .map(({ run, card }) => ({ _id: `tab-${run._id}`, runId: run._id, threadId: run.threadId!, surface: "chat", createdAt: run.createdAt, updatedAt: run.updatedAt, ...(this.seen.has(run._id) ? { seenRunId: run._id } : {}), ...(run.threadId === this.work ? { workUnitId: practiceId("work") } : {}), run, thread: this.threads.get(run.threadId!)!, card, context: null }) as unknown as SpectraRunTab);
  }

  private run(body: Record<string, unknown>, signal: AbortSignal | null): Response {
    if (body.action === "stop") {
      for (const { run } of this.runs.values()) if (run.status === "running" && (!body.runId || run._id === body.runId)) this.stopped.add(run._id);
      return json({ ok: true });
    }
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : typeof body.text === "string" ? body.text.trim() : "";
    // Steering joins a run; here the words wait for the next one, as a run that has just ended says.
    if (body.action !== "run" || !prompt) return json({ error: "This run has finished." }, 409);
    this.count += 1;
    const runId = practiceId(`run-${this.key}-${this.count}`);
    const threadId = typeof body.threadId === "string" && this.threads.has(body.threadId) ? body.threadId : practiceId(`thread-${this.key}-${this.count}`);
    const reply = practiceReply(prompt, Date.now(), [...this.threads.values()].map((thread) => thread.title), threadId === this.work);
    const started = Date.now();
    const events: Parameters<typeof ndjsonStream>[0] = [
      { event: { type: "run_created", runId, card: this.cardView(runId, threadId, reply, "running") } },
      { wait: 140, event: { type: "thread_ready", runId, threadId }, before: () => this.begin(runId, threadId, prompt, reply, started) },
    ];
    if (!this.threads.has(threadId)) events.push({ wait: 260, event: { type: "thread_title", runId, title: reply.title } });
    const { helper } = reply;
    const helperId = practiceId(`helper-${this.key}-${this.count}`);
    reply.steps.forEach((step, index) => {
      const id = `${runId}-step-${index}`;
      // The helper begins with the step that asks for it, and is seen at it from then on.
      const begins = helper && index === 1 ? () => setPracticeHelping(threadId, [{ threadId: helperId, name: helper.name, about: helper.about, doing: helper.doing }]) : undefined;
      events.push({ wait: 280, event: { type: "step", runId, id, label: step.label, status: "running" }, ...(begins ? { before: begins } : {}) });
      events.push({ wait: step.ms, event: { type: "step", runId, id, label: step.label, status: "done", durationMs: step.ms } });
    });
    for (const [index, piece] of pieces(reply.text).entries()) events.push({ wait: index ? 34 : 320, event: { type: "text_delta", runId, content: piece } });
    events.push({ wait: 220, event: { type: "final", runId, summary: reply.text, card: this.cardView(runId, threadId, reply, "completed") }, before: () => {
      this.finish(runId, threadId, reply);
      if (helper) globalThis.setTimeout(() => this.helperBack(threadId, helperId, helper), helper.ms);
    } });
    return ndjsonStream(events, this.until(runId, signal));
  }

  /** The request's own signal, or the run being stopped. */
  private until(runId: string, signal: AbortSignal | null): AbortSignal {
    const stopped = this.stopped;
    return { get aborted() { return Boolean(signal?.aborted) || stopped.has(runId); } } as AbortSignal;
  }

  private cardView(runId: string, threadId: string, reply: PracticeReply, status: SpectraResultCard["status"]) {
    return { id: `card-${runId}`, runId, status, title: reply.title, variant: "thread" as const, actions: [], provenance: { threadId }, updatedAt: Date.now() };
  }

  private keep(runId: string, threadId: string, reply: PracticeReply, run: SpectraRun) {
    const { id: _id, ...card } = this.cardView(runId, threadId, reply, run.status === "running" ? "running" : "completed");
    this.runs.delete(runId);
    this.runs.set(runId, { run, card: { ...card, _id, run, createdAt: run.createdAt, updatedAt: run.updatedAt } as SpectraResultCard });
  }

  private begin(runId: string, threadId: string, prompt: string, reply: PracticeReply, started: number) {
    const thread: SpectraThread = this.threads.get(threadId) ?? { _id: threadId, title: reply.title, origin: "chat", status: "active", createdAt: started, updatedAt: started, ...(threadId === this.work ? { workRole: "main" as const } : {}) };
    this.threads.set(threadId, { ...thread, updatedAt: started, lastRunId: runId });
    this.messages.set(threadId, [...(this.messages.get(threadId) ?? []), { _id: `${runId}-ask`, threadId, role: "user", content: prompt, runId, createdAt: started }]);
    this.keep(runId, threadId, reply, { _id: runId, status: "running", phase: "reading", sourceSurface: "chat", threadId, userPrompt: prompt, createdAt: started, updatedAt: started });
  }

  /** The helper's word is folded into the chat, and Spectra says what comes of it, without being asked. */
  private helperBack(threadId: string, helperId: string, helper: NonNullable<PracticeReply["helper"]>) {
    setPracticeHelping(threadId, []);
    const now = Date.now();
    const runId = `${helperId}-back`;
    const reply: PracticeReply = { title: this.threads.get(threadId)?.title ?? "", steps: [], text: helper.then };
    this.messages.set(threadId, [...(this.messages.get(threadId) ?? []), { _id: `${helperId}-report`, threadId, role: "assistant", content: helper.report, metadata: { helper: { threadId: helperId, name: helper.name } }, createdAt: now }]);
    this.keep(runId, threadId, reply, { _id: runId, status: "running", phase: "reading", sourceSurface: "chat", threadId, userPrompt: "", createdAt: now, updatedAt: now });
    this.finish(runId, threadId, reply, now + 1);
    this.changed();
  }

  private finish(runId: string, threadId: string, reply: PracticeReply, now = Date.now()) {
    const said = [...(this.messages.get(threadId) ?? []), { _id: `${runId}-answer`, threadId, role: "assistant" as const, content: reply.text, runId, createdAt: now }];
    this.messages.set(threadId, said);
    this.threads.set(threadId, { ...this.threads.get(threadId)!, lastRunId: runId, updatedAt: now, lastMessageAt: now, messageCount: said.length, previewText: reply.text.slice(0, 140) });
    this.keep(runId, threadId, reply, { ...this.runs.get(runId)!.run, status: "completed", outcome: "answer_only", phase: "completed", finalSummary: reply.text, updatedAt: now });
  }
}

let current: PracticeWorld | null = null;

/** Once the island has been shown, its practice threads stay to open, all of them read. */
export function practiceRead() {
  if (!current) return;
  current.readAll();
  void refreshRunTabs(true);
}

/** The work the island is shown with, on the island from now on. */
export function practiceWork() {
  const work = current?.withWork() ?? null;
  if (work) void refreshRunTabs(true);
  return work;
}

/** Practice from now until the returned function is called, which leaves nothing of it behind. */
export function startPractice() {
  const world = new PracticeWorld(() => {
    if (current !== world) return;
    spectraBus.emit("threads.changed", {});
    void refreshRunTabs(true);
  });
  current = world;
  setPractice(world.answer);
  forgetThreadRequests();
  clearRunTabs();
  void refreshRunTabs(true);
  return () => {
    current = null;
    setPracticeHelping("", []);
    setPractice(null);
    clearRunTabs();
    invalidateSpectraCache();
    forgetThreadRequests();
    forgetPractice();
    // The threads practised with leave the rail and every other list of them.
    spectraBus.emit("threads.changed", {});
    void refreshRunTabs(true);
  };
}
