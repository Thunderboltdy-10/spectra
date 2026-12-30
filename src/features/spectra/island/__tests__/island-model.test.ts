import { describe, expect, it } from "vitest";
import type { SpectraRunTab } from "../../data/api";
import { arrangeTabs, islandFront, islandStatus, MAX_DONE, SENT_START_MS, sideFor, statusLight, tabStatus } from "../island-model";
import { type PendingQuestion, onlyOnIcon, pendingQuestions, sortQuestions } from "../questions";
import { threadRow } from "../../questions/approval";
import type { SpectraRunEngine } from "../engine";

let clock = 1_000;

function tab(
  runId: string,
  {
    status = "completed",
    threadId = `thread-${runId}`,
    title = `Thread ${runId}`,
    updatedAt = (clock += 10),
    hiddenAt,
    inputRequest,
    card,
  }: {
    status?: string;
    threadId?: string;
    title?: string;
    updatedAt?: number;
    hiddenAt?: number;
    inputRequest?: SpectraRunTab["inputRequest"];
    card?: unknown;
  } = {},
): SpectraRunTab {
  return {
    _id: `tab-${runId}`,
    runId,
    threadId,
    surface: "chat",
    createdAt: updatedAt,
    updatedAt,
    hiddenAt,
    run: { _id: runId, status, updatedAt, userPrompt: title } as unknown as SpectraRunTab["run"],
    thread: { _id: threadId, title } as unknown as SpectraRunTab["thread"],
    card: (card ?? null) as SpectraRunTab["card"],
    inputRequest,
  };
}

const none = new Set<string>();

describe("island tabs", () => {
  it("puts moving and unseen finished threads in play, seen ones done", () => {
    expect(sideFor("working", false)).toBe("play");
    expect(sideFor("needs_input", true)).toBe("play");
    expect(sideFor("completed", false)).toBe("play");
    expect(sideFor("completed", true)).toBe("done");
    expect(sideFor("cancelled", false)).toBe("done");
    expect(tabStatus("completed", false)).toBe("done");
    expect(tabStatus("completed", true)).toBeNull();
    expect(tabStatus("failed_terminal", false)).toBe("problem");
    expect(tabStatus("working", true)).toBe("working");
  });

  it("orders in play toward the + and done away from it", () => {
    const tabs = [tab("a", { status: "running" }), tab("b", { status: "running" }), tab("c"), tab("d")];
    const { play, done } = arrangeTabs(tabs, { seen: new Set(["c", "d"]) });
    // Oldest at the far left, newest beside the +.
    expect(play.map((item) => item.runId)).toEqual(["a", "b"]);
    // Newest beside the +.
    expect(done.map((item) => item.runId)).toEqual(["d", "c"]);
  });

  it("shows one tab per thread, its latest run, and leaves hidden tabs out", () => {
    const tabs = [
      tab("old", { threadId: "t", updatedAt: 10 }),
      tab("new", { threadId: "t", updatedAt: 20, status: "running" }),
      tab("gone", { hiddenAt: 5 }),
    ];
    const { play, done } = arrangeTabs(tabs, { seen: none });
    expect([...play, ...done].map((item) => item.runId)).toEqual(["new"]);
  });

  it("keeps the most recent thread on the rail when every tab is hidden", () => {
    const tabs = [
      tab("older", { hiddenAt: 5, updatedAt: 10 }),
      tab("latest", { hiddenAt: 6, updatedAt: 30 }),
      tab("middle", { hiddenAt: 7, updatedAt: 20 }),
    ];
    const { play, done } = arrangeTabs(tabs, { seen: none });
    expect([...play, ...done].map((item) => item.runId)).toEqual(["latest"]);
  });

  it("never moves a tab while the user is looking", () => {
    const tabs = [tab("a")];
    const held = new Map([["a", "play" as const]]);
    expect(arrangeTabs(tabs, { seen: new Set(["a"]), held }).play.map((item) => item.runId)).toEqual(["a"]);
    expect(arrangeTabs(tabs, { seen: new Set(["a"]) }).done.map((item) => item.runId)).toEqual(["a"]);
  });

  it("keeps the done side short", () => {
    const tabs = Array.from({ length: MAX_DONE + 4 }, (_, index) => tab(`d${index}`));
    const seen = new Set(tabs.map((item) => item.runId));
    expect(arrangeTabs(tabs, { seen }).done).toHaveLength(MAX_DONE);
  });

  it("ranks the prism's one status: needs over problem over working over done", () => {
    const { play } = arrangeTabs([tab("w", { status: "running" }), tab("f", { status: "failed" }), tab("c")], { seen: none });
    expect(islandStatus(play)).toBe("problem");
    expect(islandStatus(play.filter((item) => item.runId !== "f"))).toBe("working");
    expect(islandStatus(play.filter((item) => item.runId === "c"))).toBe("done");
    expect(islandStatus([])).toBeNull();
    expect(islandStatus([], { offline: true })).toBe("offline");
  });
});

describe("island questions", () => {
  it("names what a yes for the thread covers", () => {
    expect(threadRow("Allow Library changes in this thread")).toEqual({ label: "Allow in this thread", description: "Library changes" });
    expect(threadRow("")).toEqual({ label: "Allow in this thread", description: "This kind of step" });
  });

  it("lists the live harness question first, then saved runs waiting on the user", () => {
    const engine = {
      liveExchange: {
        runId: "live",
        threadId: "thread-live",
        prompt: "Tidy my notes",
        input: {
          kind: "approval",
          toolCallId: "call-1",
          question: "Delete Old notes permanently?",
          options: [],
          alwaysAllowLabel: "Allow deleting files in this thread",
        },
      },
    } as unknown as SpectraRunEngine;
    const tabs = [
      tab("choice", {
        status: "running",
        inputRequest: {
          kind: "choice",
          messageId: "m1",
          prompt: "Which class is this quiz for?",
          options: [{ key: "a", title: "10A" }, { key: "b", title: "10B" }],
        },
      }),
      tab("quiet", { status: "running" }),
    ];
    const questions = pendingQuestions(engine, tabs);
    expect(questions.map((question) => question.key)).toEqual(["live:live:call-1", "tab:choice"]);
    expect(questions[0]).toMatchObject({ kind: "approval", alwaysAllow: { description: "Deleting files" }, allowText: false });
    expect(questions[1]).toMatchObject({ kind: "question", parts: [{ kind: "choice", options: [{ key: "a", label: "10A" }, { key: "b", label: "10B" }] }] });
  });

  it("knows a yes or no to a command, which can't be skipped", () => {
    const asked = (options: { key: string; label: string }[]) =>
      ({ liveExchange: { runId: "r", prompt: "", input: { kind: "question", toolCallId: "c", question: "Run npm install?", options } } }) as unknown as SpectraRunEngine;
    expect(pendingQuestions(asked([{ key: "allow", label: "Allow" }, { key: "deny", label: "Don't allow" }]), [])[0]?.permission).toBe(true);
    expect(pendingQuestions(asked([{ key: "a", label: "10A" }, { key: "b", label: "10B" }]), [])[0]?.permission).toBe(false);
  });

  it("keeps other threads' questions on their tabs while the open thread asks one", () => {
    const [a, b, c] = ["a", "b", "c"].map((threadId) => ({ key: threadId, threadId }) as PendingQuestion) as [PendingQuestion, PendingQuestion, PendingQuestion];
    const later = (question: PendingQuestion) => question === c;
    expect(sortQuestions([a, b, c], () => false, later)).toEqual({ asking: [a, b], waiting: [c] });
    expect(sortQuestions([a, b, c], (threadId) => threadId === "b", later)).toEqual({ asking: [], waiting: [a, c] });
    expect(sortQuestions([a, c], (threadId) => threadId === "b", later)).toEqual({ asking: [a], waiting: [c] });
  });

  it("lets the icon hand back only what has no tab, so another thread's question never keeps the field away", () => {
    const from = (threadId: string | null) => ({ key: String(threadId), threadId }) as PendingQuestion;
    const held = new Set(["quiz"]);
    expect(onlyOnIcon(from("quiz"), held)).toBe(false);
    expect(onlyOnIcon(from("elsewhere"), held)).toBe(true);
    expect(onlyOnIcon(from(null), held)).toBe(true);
  });

  it("asks nothing when nothing is waiting", () => {
    expect(pendingQuestions(null, [tab("a", { status: "running" })])).toEqual([]);
  });
});

describe("the light a status change lets out of the prism", () => {
  it("is nothing for the status the page opens with", () => {
    expect(statusLight(undefined, "needs", 10_000)).toBeNull();
    expect(statusLight(undefined, "working", 10_000)).toBeNull();
  });

  it("is warm when a question arrives", () => {
    expect(statusLight("working", "needs", 0)).toBe("needs");
    expect(statusLight(null, "needs", 0)).toBe("needs");
    expect(statusLight("needs", "needs", 0)).toBeNull();
  });

  it("is the spectrum when work starts without a message from here", () => {
    expect(statusLight(null, "working", SENT_START_MS + 1)).toBe("spectrum");
    expect(statusLight(null, "working", 200)).toBeNull();
    expect(statusLight("needs", "working", SENT_START_MS + 1)).toBeNull();
  });

  it("leaves endings to the run's own notice", () => {
    expect(statusLight("working", "done", 0)).toBeNull();
    expect(statusLight("working", "problem", 0)).toBeNull();
  });
});

describe("what stands over the island", () => {
  const none = { menu: false, threads: false, thread: null, question: null, answered: false, finished: false };
  const asked = { threadId: "a" };

  it("is one thing: what the person opened, then a question, then what came by", () => {
    const all = { ...none, menu: true, threads: true, thread: { threadId: "b", pinned: true }, question: asked, finished: true };
    expect(islandFront(all)).toBe("menu");
    expect(islandFront({ ...all, menu: false })).toBe("threads");
    expect(islandFront({ ...all, menu: false, threads: false })).toBe("thread");
    expect(islandFront({ ...all, menu: false, threads: false, thread: null })).toBe("question");
    expect(islandFront({ ...none, finished: true })).toBe("finished");
    // A permission on the page isn't covered by what finished elsewhere: that comes up after.
    expect(islandFront({ ...none, finished: true, pageAsks: true })).toBeNull();
    expect(islandFront(none)).toBeNull();
  });

  it("a question stands before a card that is only pointed at, and before its own thread's", () => {
    expect(islandFront({ ...none, thread: { threadId: "b", pinned: false }, question: asked })).toBe("question");
    expect(islandFront({ ...none, thread: { threadId: "a", pinned: true }, question: asked })).toBe("question");
    expect(islandFront({ ...none, thread: { threadId: "a", pinned: true }, answered: true })).toBe("question");
  });
});
