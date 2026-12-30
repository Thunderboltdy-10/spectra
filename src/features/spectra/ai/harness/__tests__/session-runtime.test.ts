import { describe, expect, it, vi } from "vitest";
import { answerFrom, beginsAfresh, sessionModelCaller, type KeptRecord, type SessionPorts } from "../session-runtime";
import { pretendComputer } from "./pretend-computer";
import { emptyLoopState, runHarnessLoop, type LoopDeps } from "../loop";
import { NotLetInError, ProjectAwayError, stepLine, type AnyHarnessTool, type HarnessMessage, type ModelTurn, type ToolOutcome } from "../types";

vi.mock("../../run-usage", () => ({ recordProviderUsage: vi.fn() }));

const system = (content: string): HarnessMessage => ({ role: "system", content });
const user = (content: string): HarnessMessage => ({ role: "user", content });
const reply = (content: string): HarnessMessage => ({ role: "assistant", content });
const TOOLS = [{ type: "function" as const, function: { name: "search", description: "", parameters: {} } }];

function talk(computer: ReturnType<typeof pretendComputer>, ports: Partial<SessionPorts> = {}, provider: "claude" | "codex" = "claude") {
  const records: KeptRecord[] = [];
  const caller = sessionModelCaller(provider, { accountId: "a", model: "haiku" }, { threadId: "t", runId: "run-2", onRecord: (record) => records.push(record), ...ports }, computer.open, [1, 1, 1]);
  const heard: string[] = [];
  const ask = (messages: HarnessMessage[], more: Partial<Parameters<typeof caller>[0]> = {}): Promise<ModelTurn> =>
    caller({ messages, tools: TOOLS, toolChoice: "auto", signal: new AbortController().signal, onText: (text) => heard.push(text), ...more } as Parameters<typeof caller>[0]);
  return { caller, ask, records, heard };
}

const record = (over: Partial<KeptRecord> = {}): KeptRecord => ({ provider: "claude", sessionId: "s-old", computerId: "pc", throughMessageId: "run-1", told: [], ...over });
const earlier = [user("What is osmosis?"), reply("Water moving.")];
const NOW = system("# Environment\n\nNow: Monday\nCurrent page: Home");
const thread = (...current: HarnessMessage[]) => [system("You are Spectra."), ...earlier, NOW, ...current];

describe("a thread's one conversation", () => {
  it("begins from the thread's words when nothing is kept, and says where it is kept", async () => {
    const computer = pretendComputer();
    const { ask, records, heard } = talk(computer);
    const turn = await ask(thread(user("And diffusion?")));
    expect(turn).toMatchObject({ text: "Done.", finishReason: "stop" });
    expect(heard.join("")).toBe("Done.");
    expect(computer.commands[0]).toMatchObject({ do: "start", session: { instructions: "You are Spectra.", resume: null, project: null } });
    expect(computer.said()[0]).toContain("Water moving.");
    expect(computer.says()[0]).toMatchObject({ messageId: "run-2" });
    expect(computer.says()[0]!.context).toContain("Now: Monday");
    expect(records.at(-1)).toMatchObject({ sessionId: "s1", computerId: "pc", throughMessageId: "run-2" });
  });

  it("shows that a program is being updated first, and goes on once it is there", async () => {
    const computer = pretendComputer({ first: [{ is: "waits", said: "Updating Claude Code on your computer" }] });
    const { ask, heard } = talk(computer);
    const onStep = vi.fn();
    await ask(thread(user("And diffusion?")), { onStep });
    expect(onStep.mock.calls.map(([step]) => [step.title, step.state])).toEqual([["Updating Claude Code on your computer", "running"], ["Updating Claude Code on your computer", "done"]]);
    expect(heard.join("")).toBe("Done.");
  });

  it("says where its program sums up, and keeps how long the conversation is", async () => {
    const computer = pretendComputer();
    const used = (context: number, window?: number) => ({ is: "usage", usage: { model: "haiku", input: 1, cached: 0, cacheWritten: 0, output: 1, thinking: 0, context, ...(window ? { window } : {}) } }) as const;
    const { ask, records } = talk(computer);
    computer.onSay(({ messageId }) => computer.tell(used(150_000, 1_000_000), { is: "turn-done", messageId, end: "finished" }));
    await ask(thread(user("And diffusion?")));
    expect(computer.commands[0]).toMatchObject({ do: "start", session: { compactAt: 260_000 } });
    expect(records.at(-1)).toMatchObject({ context: 150_000 });
    expect(records.at(-1)!.full).toBeUndefined();

    // The same length is nearly all of a smaller model.
    const small = pretendComputer();
    const other = talk(small);
    small.onSay(({ messageId }) => small.tell(used(150_000, 200_000), { is: "turn-done", messageId, end: "finished" }));
    await other.ask(thread(user("And diffusion?")));
    expect(other.records.at(-1)).toMatchObject({ full: true });

    // Summed up by its program: what it was told is told again.
    const long = pretendComputer();
    const third = talk(long, { kept: [{ record: record({ told: ["x"], context: 230_000 }), since: [] }] });
    long.onSay(({ messageId }) => long.tell({ is: "compacted" }, { is: "turn-done", messageId, end: "finished" }));
    await third.ask(thread(user("And diffusion?")));
    expect(third.records.at(-1)).toMatchObject({ full: true, told: [] });
    expect(third.records.at(-1)!.context).toBeUndefined();
  });

  it("begins afresh in a main chat once it is full, or long and no longer remembered", () => {
    const now = Date.now();
    const hours = (count: number) => now - count * 60 * 60_000;
    expect(beginsAfresh({ full: true }, now, now)).toBe(true);
    expect(beginsAfresh({ context: 200_000 }, hours(0.5), now)).toBe(false);
    expect(beginsAfresh({ context: 200_000 }, hours(2), now)).toBe(true);
    expect(beginsAfresh({ context: 100_000 }, hours(48), now)).toBe(false);
  });

  it("goes on with the kept one and sends only the new message", async () => {
    const computer = pretendComputer();
    const { ask } = talk(computer, { kept: [{ record: record(), since: [] }] });
    await ask(thread(user("And diffusion?")));
    expect(computer.commands[0]).toMatchObject({ do: "start", session: { resume: { sessionId: "s-old" } } });
    expect(computer.said()).toEqual(["And diffusion?"]);
  });

  it("tells it what was said since, when it missed something", async () => {
    const computer = pretendComputer();
    const { ask } = talk(computer, { kept: [{ record: record(), since: [user("I also study chemistry")] }] });
    await ask(thread(user("And diffusion?")));
    expect(computer.said()[0]).toMatch(/I also study chemistry[\s\S]*And diffusion\?/);
    expect(computer.said()[0]).not.toContain("Water moving.");
  });

  it.each([
    ["another computer has it", { record: record({ computerId: "laptop" }), since: [] }],
    ["the other program has it", { record: record({ provider: "codex" as const }), since: [] }],
    ["another AI answered since", { record: record(), since: null }],
    ["it was marked as gone", { record: record({ backTo: "gone" }), since: [] }],
  ])("starts from the thread's words when %s", async (_why, kept) => {
    const computer = pretendComputer();
    const { ask } = talk(computer, { kept: kept ? [kept] : [] });
    await ask(thread(user("And diffusion?")));
    expect(computer.commands[0]).toMatchObject({ do: "start", session: { resume: null } });
    expect(computer.said()[0]).toContain("Water moving.");
  });

  it("starts from the thread's words when the program lost the file", async () => {
    const computer = pretendComputer({ keeps: [] });
    const { ask, records } = talk(computer, { kept: [{ record: record(), since: [] }] });
    await ask(thread(user("And diffusion?")));
    expect(computer.said()[0]).toContain("Water moving.");
    expect(records.at(-1)?.sessionId).toBe("s1");
  });

  it("goes back to the message that was edited, and only says the new one", async () => {
    const computer = pretendComputer();
    const { ask } = talk(computer, { kept: [{ record: record({ backTo: "run-1" }), since: null }] });
    await ask(thread(user("And diffusion in gases?")));
    expect(computer.commands.find((command) => command.do === "go-back")).toMatchObject({ beforeMessageId: "run-1" });
    expect(computer.said()).toEqual(["And diffusion in gases?"]);
  });

  it("starts anew when it can't go back that far", async () => {
    const computer = pretendComputer({ refuse: (command) => (command.do === "go-back" ? { kind: "gone", message: "not there" } : null) });
    const { ask } = talk(computer, { kept: [{ record: record({ backTo: "run-0" }), since: null }] });
    await ask(thread(user("And diffusion?")));
    expect(computer.done()).toEqual(["start", "go-back", "start", "say"]);
    expect(computer.said()[0]).toContain("Water moving.");
  });
});

describe("tools and questions", () => {
  it("returns at a tool, answers it in the same turn, and hears the rest", async () => {
    const computer = pretendComputer();
    computer.onSay(() => computer.tell({ is: "words", partId: "a", text: "Looking." }, { is: "tool-call", callId: "c1", name: "search", input: { q: "x" } }));
    const { ask } = talk(computer);
    const before = thread(user("Find it"));
    const first = await ask(before);
    expect(first).toMatchObject({ text: "Looking.", finishReason: "tool_calls", toolCalls: [{ id: "c1", name: "search", arguments: '{"q":"x"}' }] });
    const next = ask([...before, { role: "assistant", content: "Looking.", tool_calls: [{ id: "c1", type: "function", function: { name: "search", arguments: "{}" } }] }, { role: "tool", tool_call_id: "c1", content: "Found" }]);
    await vi.waitFor(() => expect(computer.commands.at(-1)).toMatchObject({ do: "tool-result", callId: "c1", text: "Found" }));
    computer.tell({ is: "words", partId: "b", text: "Here." }, { is: "turn-done", messageId: "run-2", end: "finished" });
    expect(await next).toMatchObject({ text: "Here.", finishReason: "stop" });
    expect(computer.done().filter((each) => each === "say")).toHaveLength(1);
  });

  it("brings the program's own question to the run, and its answer back", async () => {
    const computer = pretendComputer();
    computer.onSay(() => computer.tell({ is: "ask", askId: "q1", what: "command", title: "npm install", keep: true }));
    const { ask } = talk(computer);
    const before = thread(user("Build it"));
    const first = await ask(before);
    expect(first.toolCalls[0]).toMatchObject({ id: "ask:q1", name: "computer_ask" });
    const next = ask([...before, { role: "assistant", content: "", tool_calls: [{ id: "ask:q1", type: "function", function: { name: "computer_ask", arguments: "{}" } }] }, { role: "tool", tool_call_id: "ask:q1", content: '{"decision":"allow"}' }]);
    await vi.waitFor(() => expect(computer.commands.at(-1)).toMatchObject({ do: "answer", askId: "q1", answer: { decision: "allow" } }));
    computer.tell({ is: "turn-done", messageId: "run-2", end: "finished" });
    await next;
  });

  it("never reads anything but a clear answer as a yes", () => {
    expect(answerFrom("yes")).toEqual({ decision: "deny", unanswered: true });
    expect(answerFrom('{"decision":"always"}')).toEqual({ decision: "deny", unanswered: true });
    expect(answerFrom('{"decision":"deny"}')).toEqual({ decision: "deny" });
    expect(answerFrom('{"decision":"allow-thread"}\nmore')).toEqual({ decision: "allow-thread" });
    expect(answerFrom('{"decision":"allow-always"}')).toEqual({ decision: "allow-always" });
  });

  it("shows the program's steps and keeps a line of what they did", async () => {
    const computer = pretendComputer();
    computer.onSay((command) =>
      computer.tell(
        { is: "step", stepId: "1", kind: "command", title: "npm test" },
        { is: "step-done", stepId: "1", state: "done", tail: "3 passed" },
        { is: "step", stepId: "2", kind: "read", title: "a.ts" },
        { is: "step-done", stepId: "2", state: "done" },
        { is: "turn-done", messageId: command.messageId, end: "finished" },
      ),
    );
    const steps: unknown[] = [];
    const turn = await talk(computer).ask(thread(user("Test it")), { onStep: (step) => steps.push([step.title, step.state, step.tail]) });
    expect(steps).toEqual([["npm test", "running", undefined], ["npm test", "done", "3 passed"], ["a.ts", "running", undefined], ["a.ts", "done", undefined]]);
    expect(turn.did).toEqual(["Ran npm test: worked"]);
    expect(stepLine({ id: "x", kind: "edit", title: "", state: "done", files: [{ path: "a.ts", kind: "changed", added: 1, removed: 0 }] as never })).toBe("Changed a.ts (changed)");
  });
});

describe("a run that is cut", () => {
  it("lets a waiting message in, and the turn goes on", async () => {
    const computer = pretendComputer();
    computer.onSay((command, turn) => (turn === 1 ? computer.tell({ is: "words", partId: "a", text: "Working" }) : computer.tell({ is: "words", partId: "a", text: " on." }, { is: "turn-done", messageId: command.messageId, end: "finished" })));
    const { ask } = talk(computer);
    const before = thread(user("Build it"));
    const first = await ask(before, { steerWaiting: () => true });
    expect(first).toMatchObject({ text: "Working", goesOn: true });
    const second = await ask([...before, reply("Working"), user("In blue")]);
    expect(second.text).toBe(" on.");
    expect(computer.says().map((each) => [each.messageId, each.text])).toEqual([["run-2", expect.any(String)], ["run-2#1", "In blue"]]);
  });

  it("goes on in another worker from the last word it heard", async () => {
    const computer = pretendComputer();
    computer.onSay(() => computer.tell({ is: "words", partId: "a", text: "One. " }));
    const one = talk(computer);
    const before = thread(user("Build it"));
    await one.ask(before, { shouldYield: () => true });
    const link = one.caller.link()!;
    one.caller.dispose?.();
    computer.tell({ is: "words", partId: "a", text: "Two." }, { is: "turn-done", messageId: "run-2", end: "finished" });
    const two = talk(computer, { link: JSON.parse(JSON.stringify(link)) });
    const turn = await two.ask([...before, reply("One. ")]);
    expect(turn).toMatchObject({ text: "Two.", finishReason: "stop" });
    expect(computer.done()).toEqual(["start", "say", "attach"]);
  });

  it("knows a step by its name when it ends in a later request", async () => {
    const computer = pretendComputer();
    computer.onSay(() => computer.tell({ is: "step", stepId: "s1", kind: "command", title: "rm old.txt" }, { is: "ask", askId: "q1", stepId: "s1", what: "command", title: "rm old.txt", keep: true }));
    const one = talk(computer);
    const before = thread(user("Tidy up"));
    await one.ask(before);
    const link = JSON.parse(JSON.stringify(one.caller.link()));
    one.caller.dispose?.();
    const steps: unknown[] = [];
    const next = talk(computer, { link }).ask(
      [...before, { role: "assistant", content: "", tool_calls: [{ id: "ask:q1", type: "function", function: { name: "computer_ask", arguments: "{}" } }] }, { role: "tool", tool_call_id: "ask:q1", content: '{"decision":"allow"}' }],
      { onStep: (step) => steps.push([step.kind, step.title, step.state]) },
    );
    await vi.waitFor(() => expect(computer.commands.at(-1)).toMatchObject({ do: "answer" }));
    computer.tell({ is: "step-done", stepId: "s1", state: "done" }, { is: "turn-done", messageId: "run-2", end: "finished" });
    expect((await next).did).toEqual(["Ran rm old.txt: worked"]);
    expect(steps).toEqual([["command", "rm old.txt", "done"]]);
  });

  it("keeps a call open that waits longer than its worker, and answers it from the next", async () => {
    const computer = pretendComputer();
    computer.onSay(() => computer.tell({ is: "tool-call", callId: "c1", name: "search", input: {} }));
    const outcomes: ToolOutcome[] = [{ ok: false, content: "", later: true }, { ok: true, content: "42" }];
    const search: AnyHarnessTool = { name: "search", description: "", parameters: {}, effect: "read", label: () => "Searching", execute: async () => outcomes.shift()! };
    const deps = (callModel: LoopDeps["callModel"]): LoopDeps => ({ systemPrompt: "You are Spectra.", tools: [search], callModel, decide: () => "allow", runId: "run-2", signal: new AbortController().signal });
    const one = talk(computer);
    const first = await runHarnessLoop(emptyLoopState([user("Find it")]), deps(one.caller));
    expect(first.status).toBe("yielded");
    expect(computer.done()).toEqual(["start", "say"]);
    const kept = JSON.parse(JSON.stringify({ state: first.state, link: one.caller.link() }));
    one.caller.dispose?.();
    const next = runHarnessLoop(kept.state, deps(talk(computer, { link: kept.link }).caller));
    await vi.waitFor(() => expect(computer.commands.at(-1)).toMatchObject({ do: "tool-result", callId: "c1", text: "42" }));
    computer.tell({ is: "words", partId: "b", text: "It is 42." }, { is: "turn-done", messageId: "run-2", end: "finished" });
    expect(await next).toMatchObject({ status: "completed", state: { text: "It is 42." } });
    expect(computer.done()).toEqual(["start", "say", "attach", "tool-result"]);
  });

  it("listens on after the connection was lost, and misses nothing", async () => {
    const computer = pretendComputer();
    computer.onSay(() => {
      computer.tell({ is: "words", partId: "a", text: "Before. " });
      setTimeout(() => {
        computer.drop();
        computer.tell({ is: "words", partId: "a", text: "Meanwhile. " }, { is: "turn-done", messageId: "run-2", end: "finished" });
      }, 10);
    });
    const turn = await talk(computer).ask(thread(user("Build it")));
    expect(turn.text).toBe("Before. Meanwhile. ");
    expect(computer.dials()).toBe(2);
  });

  it("opens the conversation again when the desktop app was restarted, and asks it to go on", async () => {
    const computer = pretendComputer();
    computer.onSay(() => computer.tell({ is: "tool-call", callId: "c1", name: "search", input: {} }));
    const one = talk(computer);
    const before = thread(user("Find it"));
    await one.ask(before);
    const link = one.caller.link()!;
    computer.restart();
    computer.onSay((command) => computer.tell({ is: "words", partId: "z", text: "Found." }, { is: "turn-done", messageId: command.messageId, end: "finished" }));
    const two = talk(computer, { link });
    const turn = await two.ask([...before, { role: "assistant", content: "", tool_calls: [{ id: "c1", type: "function", function: { name: "search", arguments: "{}" } }] }, { role: "tool", tool_call_id: "c1", content: "The answer is 42" }]);
    expect(turn.text).toBe("Found.");
    expect(computer.said().at(-1)).toMatch(/The answer is 42[\s\S]*Go on with the request/);
  });

  it("stops the turn there and keeps the conversation", async () => {
    const computer = pretendComputer();
    computer.onSay(() => computer.tell({ is: "words", partId: "a", text: "Hm" }));
    const { ask, caller } = talk(computer);
    const stop = new AbortController();
    const turn = ask(thread(user("Build it")), { signal: stop.signal });
    setTimeout(() => stop.abort(new Error("stopped")), 10);
    await expect(turn).rejects.toThrow("stopped");
    await caller.stop();
    expect(computer.commands.at(-1)).toMatchObject({ do: "stop" });
    expect(caller.link()?.sessionId).toBe("s1");
  });
});

describe("projects", () => {
  const project = { place: { projectId: "snake" }, name: "Snake game", computerId: "pc" };

  it("opens the project with the conversation", async () => {
    const computer = pretendComputer();
    await talk(computer, { project }).ask(thread(user("Make it faster")));
    expect(computer.commands[0]).toMatchObject({ do: "start", session: { project: { projectId: "snake" } } });
  });

  it("says so in one line when its computer is off, or isn't this one", async () => {
    const off = pretendComputer();
    off.away(true);
    await expect(talk(off, { project }).ask(thread(user("Make it faster")))).rejects.toBeInstanceOf(ProjectAwayError);
    await expect(talk(pretendComputer({ id: "laptop" }), { project }).ask(thread(user("Make it faster")))).rejects.toThrow(/Snake game is on a computer/);
  });

  it("tells the computer whose words these are, as they stand at each step, and stops where they aren't enough", async () => {
    let word: string | undefined = "first";
    const computer = pretendComputer({ refuse: (command) => (command.do === "say" && command.by === undefined ? { kind: "not-let-in", message: "This device isn’t let in on the computer yet." } : null) });
    const { ask } = talk(computer, { project, goAhead: () => word });
    await ask(thread(user("Make it faster")));
    expect(computer.commands.map((each) => each.by)).toEqual(computer.commands.map(() => "first"));
    word = undefined;
    await expect(talk(computer, { project, goAhead: () => word }).ask(thread(user("And louder")))).rejects.toBeInstanceOf(NotLetInError);
  });

  it("opens one in the middle of a turn and learns what it is called", async () => {
    const computer = pretendComputer();
    computer.onSay(() => computer.tell({ is: "tool-call", callId: "c1", name: "open_code", input: { new: "Snake" } }));
    const seen: unknown[] = [];
    const { ask, caller } = talk(computer, { onProject: (opened) => seen.push(opened) });
    const before = thread(user("Make a snake game"));
    await ask(before);
    const opening = caller.openProject({ new: "Snake" });
    await vi.waitFor(() => expect(computer.commands.at(-1)).toMatchObject({ do: "open-project", project: { new: "Snake" } }));
    computer.tell({ is: "project", project: { projectId: "p9" }, name: "Snake" });
    expect(await opening).toEqual({ projectId: "p9", name: "Snake" });
    // Ordinary work asks nothing, in any project.
    expect(computer.commands.find((each) => each.do === "start")).toMatchObject({ session: { settings: { mode: "edits" } } });
    const next = ask([...before, { role: "assistant", content: "", tool_calls: [{ id: "c1", type: "function", function: { name: "open_code", arguments: "{}" } }] }, { role: "tool", tool_call_id: "c1", content: "Opening" }]);
    await vi.waitFor(() => expect(computer.commands.at(-1)?.do).toBe("tool-result"));
    computer.tell({ is: "turn-done", messageId: "run-2", end: "finished" });
    await next;
    expect(seen).toEqual([{ place: { projectId: "p9" }, name: "Snake", computerId: "pc" }]);
  });
});
