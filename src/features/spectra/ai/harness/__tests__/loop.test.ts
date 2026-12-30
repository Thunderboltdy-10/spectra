import { describe, expect, it, vi } from "vitest";
import {
  ALREADY_READ_RESULT,
  UNCHANGED_RESULT,
  FAILED_TURNS_LIMIT,
  SAME_FAILURE_LIMIT,
  emptyLoopState,
  runHarnessLoop,
  type LoopDeps,
  type ModelCaller,
} from "../loop";
import {
  ProviderUnavailableError,
  RunStalledError,
  type AnyHarnessTool,
  type HarnessMessage,
  type ModelTurn,
} from "../types";

type Script = Array<ModelTurn | ((messages: HarnessMessage[]) => ModelTurn)>;

function scripted(script: Script) {
  const seen: HarnessMessage[][] = [];
  const choices: string[] = [];
  let index = 0;
  const caller: ModelCaller = async ({ messages, onText, toolChoice }) => {
    seen.push(messages);
    choices.push(toolChoice);
    const step = script[Math.min(index, script.length - 1)]!;
    index += 1;
    const turn = typeof step === "function" ? step(messages) : step;
    if (turn.text) onText(turn.text);
    return turn;
  };
  return { caller, seen, choices, count: () => index };
}

function call(id: string, name: string, args: Record<string, unknown> = {}) {
  return { id, name, arguments: JSON.stringify(args) };
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function tool(partial: Partial<AnyHarnessTool> & { name: string }): AnyHarnessTool {
  return {
    description: partial.name,
    parameters: { type: "object", properties: {} },
    effect: "read",
    label: () => partial.name,
    execute: async () => ({ ok: true, content: "ok" }),
    ...partial,
  };
}

function deps(overrides: Partial<LoopDeps> & Pick<LoopDeps, "callModel" | "tools">): LoopDeps {
  return {
    systemPrompt: "You are Spectra.",
    decide: ({ effect }) => (effect === "read" || effect === "write" ? "allow" : "ask"),
    runId: "run_1",
    signal: new AbortController().signal,
    ...overrides,
  };
}

const user = (content: string): HarnessMessage => ({ role: "user", content });

describe("the stall watch", () => {
  const hang: ModelCaller = ({ signal }) =>
    new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));

  it("starts a stalled turn again once by itself, then stops it as stalled, not stopped", async () => {
    let calls = 0;
    const counted: ModelCaller = (input) => {
      calls += 1;
      return hang(input);
    };
    const result = await runHarnessLoop(emptyLoopState([user("hi")]), deps({ callModel: counted, tools: [], stallLimitMs: 20 }));
    expect(calls).toBe(2);
    expect(result.status).toBe("failed");
    expect(result.status === "failed" && result.error).toBeInstanceOf(RunStalledError);
  });

  it("finishes when the restarted turn answers, without the stalled turn's words", async () => {
    let calls = 0;
    const once: ModelCaller = (input) => {
      calls += 1;
      if (calls > 1) return Promise.resolve({ text: "Here it is.", toolCalls: [] });
      input.onText("Half a");
      return hang(input);
    };
    const result = await runHarnessLoop(emptyLoopState([user("hi")]), deps({ callModel: once, tools: [], stallLimitMs: 20 }));
    expect(result.status).toBe("completed");
    expect(result.state.text).not.toContain("Half a");
  });

  it("lets a slow model that keeps streaming finish", async () => {
    const trickle: ModelCaller = async ({ onText }) => {
      for (let index = 0; index < 5; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        onText(".");
      }
      return { text: ".....", toolCalls: [] };
    };
    const result = await runHarnessLoop(emptyLoopState([user("hi")]), deps({ callModel: trickle, tools: [], stallLimitMs: 30 }));
    expect(result.status).toBe("completed");
  });

  it("still reports the person's stop as stopped", async () => {
    const control = new AbortController();
    const pending = runHarnessLoop(emptyLoopState([user("hi")]), deps({ callModel: hang, tools: [], signal: control.signal, stallLimitMs: 1_000 }));
    control.abort();
    expect((await pending).status).toBe("stopped");
  });
});

describe("the environment between turns", () => {
  it("adds what changed as a note, so every turn starts with exactly what the last one sent", async () => {
    const model = scripted([
      { text: "", toolCalls: [call("c1", "look")] },
      { text: "", toolCalls: [call("c2", "look")] },
      { text: "Done.", toolCalls: [] },
    ]);
    const answers = ["[Spectra] Bridge: online.", null];
    const environmentChange = vi.fn(async () => answers.shift() ?? null);
    await runHarnessLoop(emptyLoopState([user("hi")]), deps({ callModel: model.caller, tools: [tool({ name: "look" })], environmentChange, environment: () => "Bridge: offline." }));
    // Never before the first turn.
    expect(environmentChange).toHaveBeenCalledTimes(2);
    expect(model.seen[1]!.slice(0, model.seen[0]!.length)).toEqual(model.seen[0]);
    expect(model.seen[2]!.slice(0, model.seen[1]!.length)).toEqual(model.seen[1]);
    expect(model.seen[1]!.at(-1)).toEqual(user("[Spectra] Bridge: online."));
  });

  it("puts the environment after the conversation so far, right before the request", async () => {
    const model = scripted([{ text: "Hello again.", toolCalls: [] }]);
    const state = { ...emptyLoopState([user("first"), { role: "assistant", content: "reply" }, user("second")]), environmentAt: 2 };
    await runHarnessLoop(state, deps({ callModel: model.caller, tools: [], environment: () => "Now: Monday" }));
    expect(model.seen[0]!.map((message) => [message.role, message.content])).toEqual([
      ["system", "You are Spectra."],
      ["user", "first"],
      ["assistant", "reply"],
      ["system", "Now: Monday"],
      ["user", "second"],
    ]);
  });

  it("tells the environment afresh once the conversation was summarised", async () => {
    const model = scripted([
      { text: "", toolCalls: [call("c1", "look")] },
      { text: "Done.", toolCalls: [] },
    ]);
    let now = "Now: Monday";
    let checks = 0;
    const state = { ...emptyLoopState([user("first"), { role: "assistant", content: "reply" }, user("second")]), environmentAt: 2 };
    await runHarnessLoop(state, deps({
      callModel: model.caller, tools: [tool({ name: "look" })], environment: () => now,
      compact: async ({ messages }) => {
        checks += 1;
        if (checks < 2) return null;
        now = "Now: Tuesday";
        return { summary: "notes", messages: [user("notes"), ...messages.slice(2)] };
      },
    }));
    expect(model.seen[1]!.slice(0, 3).map((message) => message.content)).toEqual(["You are Spectra.", "Now: Tuesday", "notes"]);
  });
});

describe("a run that goes round in circles", () => {
  const failing = (execute: () => Promise<{ ok: boolean; content: string }>) => tool({ name: "save", effect: "write", execute });

  it("stops running a call that keeps failing the same way, then ends with an account of it", async () => {
    const execute = vi.fn(async () => ({ ok: false, content: "The file is locked." }));
    const seen: Array<{ choice: string; last: unknown }> = [];
    const outcome = await runHarnessLoop(emptyLoopState([user("save it")]), deps({
      tools: [failing(execute)],
      callModel: async ({ messages, toolChoice }) => {
        seen.push({ choice: toolChoice, last: messages.at(-1) });
        return toolChoice === "none" ? { text: "It couldn't be saved.", toolCalls: [] } : { text: "", toolCalls: [call(`c${seen.length}`, "save", { id: "a" })] };
      },
    }));
    expect(outcome.status).toBe("completed");
    expect(execute).toHaveBeenCalledTimes(SAME_FAILURE_LIMIT);
    expect(seen).toHaveLength(FAILED_TURNS_LIMIT + 1);
    expect(seen[SAME_FAILURE_LIMIT + 1]!.last).toMatchObject({ role: "tool", content: expect.stringContaining("Not run: this exact call has failed") });
    expect(seen.at(-1)).toMatchObject({ choice: "none", last: { content: expect.stringContaining("keep giving the same result") } });
  });

  it("ends when nothing has worked for many turns, whatever the arguments", async () => {
    let turns = 0;
    const outcome = await runHarnessLoop(emptyLoopState([user("save it")]), deps({
      tools: [failing(async () => ({ ok: false, content: `Refused ${turns}` }))],
      callModel: async ({ toolChoice }) => {
        turns += 1;
        return toolChoice === "none" ? { text: "Nothing worked.", toolCalls: [] } : { text: "", toolCalls: [call(`c${turns}`, "save", { try: turns })] };
      },
    }));
    expect(outcome.status).toBe("completed");
    expect(turns).toBe(FAILED_TURNS_LIMIT + 1);
  });

  it("lets long work go on when steps succeed between failures", async () => {
    let turns = 0;
    const outcome = await runHarnessLoop(emptyLoopState([user("many edits")]), deps({
      tools: [tool({ name: "save", effect: "write", execute: async () => (turns % 10 === 0 ? { ok: true, content: `Saved ${turns}` } : { ok: false, content: `Refused ${turns}` }) })],
      callModel: async ({ toolChoice }) => {
        turns += 1;
        expect(toolChoice).toBe("auto");
        return turns > 60 ? { text: "Done.", toolCalls: [] } : { text: "", toolCalls: [call(`c${turns}`, "save", { try: turns })] };
      },
    }));
    expect(outcome.status).toBe("completed");
    expect(turns).toBe(61);
  });

  it("tries again once the user has said something", async () => {
    const execute = vi.fn(async () => ({ ok: false, content: "The file is locked." }));
    let turns = 0;
    let told = false;
    await runHarnessLoop(emptyLoopState([user("save it")]), deps({
      tools: [failing(execute)],
      callModel: async () => {
        turns += 1;
        return turns > SAME_FAILURE_LIMIT + 1 ? { text: "Done.", toolCalls: [] } : { text: "", toolCalls: [call(`c${turns}`, "save", { id: "a" })] };
      },
      hooks: {
        checkpoint: async () => {
          if (turns !== SAME_FAILURE_LIMIT || told) return;
          told = true;
          return { steers: [{ text: "I closed it, try again" }] };
        },
      },
    }));
    expect(execute).toHaveBeenCalledTimes(SAME_FAILURE_LIMIT + 1);
  });

  it("answers a message sent while the last turn of a spent budget was written", async () => {
    let turns = 0;
    let sent = false;
    const choices: string[] = [];
    const outcome = await runHarnessLoop(emptyLoopState([user("go")]), deps({
      tools: [tool({ name: "look" })],
      budgets: { maxTurns: 1, wallClockMs: 60_000 },
      callModel: async ({ toolChoice }) => {
        turns += 1;
        choices.push(toolChoice);
        return turns === 1 ? { text: "", toolCalls: [call("c1", "look")] } : { text: `Answer ${turns}`, toolCalls: [] };
      },
      hooks: {
        checkpoint: async () => {
          if (turns !== 2 || sent) return;
          sent = true;
          return { steers: [{ text: "One more thing" }] };
        },
      },
    }));
    expect(outcome.status).toBe("completed");
    expect(outcome.state.messages.filter((message) => message.content === "One more thing")).toHaveLength(1);
    expect(choices).toEqual(["auto", "none", "auto"]);
  });
});

describe("runHarnessLoop", () => {
  it("returns a rejected argument error without exposing unparsed input to presentation hooks", async () => {
    const command = tool({
      name: "command",
      parse: () => { throw new Error("Unknown command"); },
      shows: (args: { work: { id: string } }) => args.work.id,
    });
    const model = scripted([
      { text: "", toolCalls: [call("invalid", "command", { id: "missing" })] },
      (messages) => {
        expect(messages.at(-1)).toEqual({ role: "tool", tool_call_id: "invalid", content: "command: Unknown command" });
        return { text: "I can try another command.", toolCalls: [] };
      },
    ]);
    const outcome = await runHarnessLoop(emptyLoopState([user("go")]), deps({
      callModel: model.caller,
      tools: [command],
      hooks: { onToolStart: (step) => { if (step.args) step.tool?.shows?.(step.args); } },
    }));
    expect(outcome.status).toBe("completed");
  });

  it("answers in one model call when no tools are needed", async () => {
    const model = scripted([{ text: "Hello! What are you working on?", toolCalls: [] }]);
    const texts: string[] = [];
    const outcome = await runHarnessLoop(
      emptyLoopState([user("hello")]),
      deps({ callModel: model.caller, tools: [], hooks: { onText: (d) => texts.push(d) } }),
    );
    expect(outcome.status).toBe("completed");
    expect(model.count()).toBe(1);
    expect(outcome.state.text).toBe("Hello! What are you working on?");
    expect(texts.join("")).toBe(outcome.state.text);
    expect(model.seen[0]![0]).toEqual({ role: "system", content: "You are Spectra." });
  });

  it("runs independent calls in parallel and keeps results in call order", async () => {
    const gate = deferred();
    const started: string[] = [];
    const slow = tool({
      name: "slow",
      execute: async () => {
        started.push("slow");
        await gate.promise;
        return { ok: true, content: "slow done" };
      },
    });
    const fast = tool({
      name: "fast",
      execute: async () => {
        started.push("fast");
        gate.resolve();
        return { ok: true, content: "fast done" };
      },
    });
    const model = scripted([
      { text: "", toolCalls: [call("a", "slow"), call("b", "fast")] },
      { text: "Both done.", toolCalls: [] },
    ]);
    const outcome = await runHarnessLoop(
      emptyLoopState([user("go")]),
      deps({ callModel: model.caller, tools: [slow, fast] }),
    );
    expect(outcome.status).toBe("completed");
    // fast had to start while slow was waiting, or the gate would never open.
    expect(started).toEqual(["slow", "fast"]);
    const tools = outcome.state.messages.filter((m) => m.role === "tool");
    expect(tools.map((m) => (m as { content: string }).content)).toEqual(["slow done", "fast done"]);
  });

  it("runs writes to the same artifact in order", async () => {
    const order: string[] = [];
    const edit = tool({
      name: "edit",
      effect: "write",
      targets: (args) => [String(args.id)],
      execute: async (args) => {
        order.push(`start ${args.step}`);
        await new Promise((resolve) => setTimeout(resolve, args.step === 1 ? 20 : 1));
        order.push(`end ${args.step}`);
        return { ok: true, content: `step ${args.step}` };
      },
    });
    const model = scripted([
      {
        text: "",
        toolCalls: [call("a", "edit", { id: "doc", step: 1 }), call("b", "edit", { id: "doc", step: 2 })],
      },
      { text: "Done.", toolCalls: [] },
    ]);
    await runHarnessLoop(emptyLoopState([user("edit")]), deps({ callModel: model.caller, tools: [edit] }));
    expect(order).toEqual(["start 1", "end 1", "start 2", "end 2"]);
  });

  it("serializes an exclusive reversal between independent writes", async () => {
    const order: string[] = [];
    const edit = tool({ name: "edit", execute: async (args) => {
      order.push(`start ${args.step}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push(`end ${args.step}`);
      return { ok: true, content: "saved" };
    } });
    const undo = tool({ name: "undo", exclusive: true, execute: async () => {
      order.push("undo");
      return { ok: true, content: "undone" };
    } });
    const model = scripted([{ text: "", toolCalls: [call("a", "edit", { step: 1 }), call("b", "undo"), call("c", "edit", { step: 2 })] }, { text: "Done", toolCalls: [] }]);
    await runHarnessLoop(emptyLoopState([user("undo")]), deps({ callModel: model.caller, tools: [edit, undo] }));
    expect(order).toEqual(["start 1", "end 1", "undo", "start 2", "end 2"]);
  });

  it("holds following writes behind a paused reversal and preserves its approval scope on resume", async () => {
    const edit = vi.fn(async () => ({ ok: true, content: "saved" }));
    const undo = tool({ name: "undo", exclusive: true, execute: async (_args, ctx) => {
      if (!ctx.approved) return { ok: false, content: "", pause: { kind: "approval", category: "bridge_files", question: "Undo desktop changes?", approvalScope: "previous:attempt-1" } };
      expect(ctx.approvalScope).toBe("previous:attempt-1");
      expect(edit).not.toHaveBeenCalled();
      return { ok: true, content: "undone" };
    } });
    const model = scripted([{ text: "", toolCalls: [call("a", "undo"), call("b", "edit")] }, { text: "Done", toolCalls: [] }]);
    const options = deps({ callModel: model.caller, tools: [undo, tool({ name: "edit", execute: edit })] });
    const paused = await runHarnessLoop(emptyLoopState([user("undo")]), options);
    expect(paused.status).toBe("paused");
    expect(edit).not.toHaveBeenCalled();
    const resumed = await runHarnessLoop(JSON.parse(JSON.stringify(paused.state)), options, { kind: "approval", allowed: true });
    expect(resumed.status).toBe("completed");
    expect(edit).toHaveBeenCalledOnce();
  });

  it("goes on without what would ask, when nobody is there to answer", async () => {
    const ran: string[] = [];
    const remove = tool({ name: "remove", effect: "irreversible", category: () => "permanent_delete", question: () => "Delete it?", execute: async () => { ran.push("remove"); return { ok: true, content: "gone" }; } });
    const keep = tool({ name: "keep", execute: async () => ({ ok: false, content: "", pause: { kind: "question", question: "Keep it online instead?" } }) });
    const look = tool({ name: "look", execute: async () => { ran.push("look"); return { ok: true, content: "looked" }; } });
    const model = scripted([{ text: "", toolCalls: [call("a", "remove"), call("b", "keep"), call("c", "look")] }, { text: "Done", toolCalls: [] }]);
    const ended = await runHarnessLoop(emptyLoopState([user("go")]), deps({ callModel: model.caller, tools: [remove, keep, look], nobodyThere: true }));
    expect(ended.status).toBe("completed");
    expect(ran).toEqual(["look"]);
    const said = JSON.stringify(ended.state.messages);
    expect(said).toContain("Delete it?");
    expect(said).toContain("Keep it online instead?");
  });

  it("does not run a reversal ahead of an earlier deferred write", async () => {
    const order: string[] = [];
    const edit = tool({ name: "edit", effect: "settings", category: () => "settings", execute: async () => { order.push("edit"); return { ok: true, content: "saved" }; } });
    const undo = tool({ name: "undo", exclusive: true, execute: async () => { order.push("undo"); return { ok: true, content: "undone" }; } });
    const model = scripted([{ text: "", toolCalls: [call("a", "edit"), call("b", "undo")] }, { text: "Done", toolCalls: [] }]);
    const options = deps({ callModel: model.caller, tools: [edit, undo] });
    const paused = await runHarnessLoop(emptyLoopState([user("go")]), options);
    expect(order).toEqual([]);
    await runHarnessLoop(paused.state, options, { kind: "approval", allowed: true });
    expect(order).toEqual(["edit", "undo"]);
  });

  it("turns tool errors and bad arguments into results the model reads", async () => {
    const broken = tool({
      name: "broken",
      execute: async () => {
        throw new Error("the sheet range B0 does not exist");
      },
    });
    const model = scripted([
      {
        text: "",
        toolCalls: [
          call("a", "broken"),
          { id: "b", name: "broken", arguments: "{not json" },
          call("c", "missing_tool"),
        ],
      },
      { text: "I hit a problem.", toolCalls: [] },
    ]);
    const outcome = await runHarnessLoop(
      emptyLoopState([user("go")]),
      deps({ callModel: model.caller, tools: [broken] }),
    );
    expect(outcome.status).toBe("completed");
    const results = outcome.state.messages
      .filter((m) => m.role === "tool")
      .map((m) => (m as { content: string }).content);
    expect(results[0]).toContain("the sheet range B0 does not exist");
    expect(results[1]).toContain("not one valid JSON object");
    expect(results[2]).toContain('no tool called "missing_tool"');
  });

  it("adds a note on the third identical call and never rejects it", async () => {
    const look = tool({ name: "look", execute: async () => ({ ok: true, content: "same" }) });
    const model = scripted([
      { text: "", toolCalls: [call("a", "look", { q: 1 })] },
      { text: "", toolCalls: [call("b", "look", { q: 1 })] },
      { text: "", toolCalls: [call("c", "look", { q: 1 })] },
      { text: "Done.", toolCalls: [] },
    ]);
    const outcome = await runHarnessLoop(
      emptyLoopState([user("go")]),
      deps({ callModel: model.caller, tools: [look] }),
    );
    const results = outcome.state.messages
      .filter((m) => m.role === "tool")
      .map((m) => (m as { content: string }).content);
    expect(results[0]).toBe("same");
    expect(results[1]).toBe("same");
    expect(results[2]).toContain("call 3 with exactly the same arguments");
    expect(outcome.status).toBe("completed");
  });

  it("answers a repeated stable read from the result already above, then runs it if asked again", async () => {
    const execute = vi.fn(async () => ({ ok: true, content: "Paper 1: 40 multiple-choice questions." }));
    const guide = tool({ name: "read_syllabus", stable: true, execute });
    const model = scripted([
      { text: "", toolCalls: [call("a", "read_syllabus", { subject: "Physics", section: "Paper 1" })] },
      { text: "", toolCalls: [call("b", "read_syllabus", { section: "Paper 1", subject: "Physics" })] },
      { text: "", toolCalls: [call("c", "read_syllabus", { subject: "Physics", section: "Paper 1" })] },
      { text: "", toolCalls: [call("d", "read_syllabus", { subject: "Physics", section: "Paper 2" })] },
      { text: "Done.", toolCalls: [] },
    ]);
    const outcome = await runHarnessLoop(emptyLoopState([user("go")]), deps({ callModel: model.caller, tools: [guide] }));
    const results = outcome.state.messages.filter((m) => m.role === "tool").map((m) => (m as { content: string }).content);
    expect(results[0]).toBe("Paper 1: 40 multiple-choice questions.");
    expect(results[1]).toBe(ALREADY_READ_RESULT);
    // Asked again after the pointer: the model may have lost it, so it runs.
    expect(results[2]).toBe("Paper 1: 40 multiple-choice questions.");
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it("runs a repeated read again when its earlier result was a failure, and never dedupes ordinary reads", async () => {
    let attempt = 0;
    const guide = tool({ name: "read_syllabus", stable: true, execute: async () => (++attempt === 1 ? Promise.reject(new Error("offline")) : { ok: true, content: "Guide" }) });
    const look = tool({ name: "look", execute: async () => ({ ok: true, content: "fresh" }) });
    const model = scripted([
      { text: "", toolCalls: [call("a", "read_syllabus", { subject: "Physics" }), call("x", "look")] },
      { text: "", toolCalls: [call("b", "read_syllabus", { subject: "Physics" }), call("y", "look")] },
      { text: "Done.", toolCalls: [] },
    ]);
    const outcome = await runHarnessLoop(emptyLoopState([user("go")]), deps({ callModel: model.caller, tools: [guide, look] }));
    const results = outcome.state.messages.filter((m) => m.role === "tool").map((m) => (m as { content: string }).content);
    expect(results[0]).toContain("read_syllabus failed");
    expect(results).toContain("Guide");
    expect(results.filter((content) => content === "fresh")).toHaveLength(2);
  });

  it("says a long read is unchanged instead of sending it whole again, and sends it when it has changed", async () => {
    const page = (word: string) => `${word} `.repeat(300);
    const pages = [page("one"), page("one"), page("two")];
    const look = tool({ name: "look", execute: async () => ({ ok: true, content: pages.shift()! }) });
    const model = scripted([
      { text: "", toolCalls: [call("a", "look", { id: 1 })] },
      { text: "", toolCalls: [call("b", "look", { id: 1, whole: true })] },
      { text: "", toolCalls: [call("c", "look", { id: 1 })] },
      { text: "Done.", toolCalls: [] },
    ]);
    const outcome = await runHarnessLoop(emptyLoopState([user("go")]), deps({ callModel: model.caller, tools: [look] }));
    const results = outcome.state.messages.filter((m) => m.role === "tool").map((m) => (m as { content: string }).content);
    expect(results).toEqual([page("one"), UNCHANGED_RESULT, page("two")]);
  });

  it("gives the model one final turn without tools when the turn budget runs out", async () => {
    const look = tool({ name: "look", execute: async () => ({ ok: true, content: String(Math.random()) }) });
    const model = scripted([
      (messages) =>
        messages.some((m) => m.role === "user" && String(m.content).includes("budget"))
          ? { text: "Here is what is done.", toolCalls: [call("z", "look")] }
          : { text: "", toolCalls: [call(`c${messages.length}`, "look")] },
    ]);
    const outcome = await runHarnessLoop(
      emptyLoopState([user("go")]),
      deps({ callModel: model.caller, tools: [look], budgets: { maxTurns: 3, wallClockMs: 60_000 } }),
    );
    expect(outcome.status).toBe("completed");
    expect(model.count()).toBe(4);
    expect(model.choices.at(-1)).toBe("none");
    expect(outcome.state.text).toContain("Here is what is done.");
    // The tool call in the final turn is ignored.
    expect(outcome.state.messages.at(-1)).toEqual({ role: "assistant", content: "Here is what is done." });
  });

  it("gives the final turn when the wall clock runs out", async () => {
    let clock = 0;
    const look = tool({
      name: "look",
      execute: async () => {
        clock += 10_000;
        return { ok: true, content: `t${clock}` };
      },
    });
    const model = scripted([
      (messages) => ({ text: "", toolCalls: [call(`c${messages.length}`, "look")] }),
    ]);
    const outcome = await runHarnessLoop(
      emptyLoopState([user("go")]),
      deps({
        callModel: model.caller,
        tools: [look],
        now: () => clock,
        budgets: { maxTurns: 200, wallClockMs: 25_000 },
      }),
    );
    expect(outcome.status).toBe("completed");
    expect(model.choices.at(-1)).toBe("none");
    expect(model.count()).toBe(4);
  });

  it("stops cleanly mid-tool and keeps the artifact already done", async () => {
    const controller = new AbortController();
    const done = tool({
      name: "done",
      effect: "write",
      execute: async () => ({
        ok: true,
        content: "created",
        artifacts: [{ id: "a1", type: "document", title: "Notes", action: "created" }],
      }),
    });
    const hang = tool({
      name: "hang",
      execute: (_args, ctx) =>
        new Promise((_resolve, reject) => {
          ctx.signal.addEventListener("abort", () => reject(ctx.signal.reason));
          setTimeout(() => controller.abort(new DOMException("stop", "AbortError")), 5);
        }),
    });
    const model = scripted([
      { text: "", toolCalls: [call("a", "done")] },
      { text: "", toolCalls: [call("b", "hang")] },
      { text: "never", toolCalls: [] },
    ]);
    const checkpoint = vi.fn();
    const outcome = await runHarnessLoop(
      emptyLoopState([user("go")]),
      deps({ callModel: model.caller, tools: [done, hang], signal: controller.signal, hooks: { checkpoint } }),
    );
    expect(outcome.status).toBe("stopped");
    expect(outcome.state.artifacts).toEqual([
      { id: "a1", type: "document", title: "Notes", action: "created" },
    ]);
    const last = outcome.state.messages.at(-1) as { role: string; content: string };
    expect(last.role).toBe("tool");
    expect(last.content).toContain("Stopped by the user");
    expect(checkpoint).toHaveBeenCalled();
  });

  it("fails only when the provider is unreachable", async () => {
    const caller: ModelCaller = async () => {
      throw new ProviderUnavailableError("down");
    };
    const outcome = await runHarnessLoop(emptyLoopState([user("go")]), deps({ callModel: caller, tools: [] }));
    expect(outcome.status).toBe("failed");
  });

  it("withdraws text a failed provider attempt streamed", async () => {
    const resets: string[] = [];
    const caller: ModelCaller = async ({ onText, onRetry }) => {
      onText("partial ans");
      onRetry();
      onText("Full answer.");
      return { text: "Full answer.", toolCalls: [] };
    };
    const outcome = await runHarnessLoop(
      emptyLoopState([user("go")]),
      deps({ callModel: caller, tools: [], hooks: { onTextReset: (text) => resets.push(text) } }),
    );
    expect(outcome.state.text).toBe("Full answer.");
    expect(resets).toEqual([""]);
  });

  it("joins a message sent mid-run into the next turn", async () => {
    const look = tool({ name: "look" });
    let steered = false;
    const model = scripted([
      { text: "", toolCalls: [call("a", "look")] },
      (messages) => {
        expect(messages.at(-1)).toEqual(user("also add a summary"));
        return { text: "Added.", toolCalls: [] };
      },
    ]);
    const outcome = await runHarnessLoop(
      emptyLoopState([user("go")]),
      deps({
        callModel: model.caller,
        tools: [look],
        hooks: {
          checkpoint: () => {
            if (steered) return;
            steered = true;
            return { steers: [{ text: "also add a summary" }] };
          },
        },
      }),
    );
    expect(outcome.status).toBe("completed");
    expect(model.count()).toBe(2);
  });

  it("joins files sent mid-run with their message, and files alone with a plain lead", async () => {
    const look = tool({ name: "look" });
    let steered = false;
    const image = { type: "image_url" as const, image_url: { url: "data:image/png;base64,AAAA" } };
    const model = scripted([
      { text: "", toolCalls: [call("a", "look")] },
      (messages) => {
        expect(messages.at(-2)).toEqual({ role: "user", content: [{ type: "text", text: "use this photo" }, image] });
        expect(messages.at(-1)).toEqual({ role: "user", content: [{ type: "text", text: "Files I attached:" }, image] });
        return { text: "Used it.", toolCalls: [] };
      },
    ]);
    const outcome = await runHarnessLoop(
      emptyLoopState([user("go")]),
      deps({
        callModel: model.caller,
        tools: [look],
        hooks: {
          checkpoint: () => {
            if (steered) return;
            steered = true;
            return { steers: [{ text: "use this photo", parts: [image] }, { text: "", parts: [image] }] };
          },
        },
      }),
    );
    expect(outcome.status).toBe("completed");
  });

  it("takes a message sent during the final text turn as one more turn", async () => {
    let checks = 0;
    const model = scripted([
      { text: "First.", toolCalls: [] },
      { text: "Second.", toolCalls: [] },
    ]);
    const outcome = await runHarnessLoop(
      emptyLoopState([user("go")]),
      deps({
        callModel: model.caller,
        tools: [],
        hooks: { checkpoint: () => (checks++ === 0 ? { steers: [{ text: "and then?" }] } : undefined) },
      }),
    );
    expect(model.count()).toBe(2);
    expect(outcome.state.text).toBe("First.\n\nSecond.");
  });

  it("survives a failing checkpoint", async () => {
    const model = scripted([
      { text: "", toolCalls: [call("a", "look")] },
      { text: "Done.", toolCalls: [] },
    ]);
    const outcome = await runHarnessLoop(
      emptyLoopState([user("go")]),
      deps({
        callModel: model.caller,
        tools: [tool({ name: "look" })],
        hooks: {
          checkpoint: async () => {
            throw new Error("convex is down");
          },
        },
      }),
    );
    expect(outcome.status).toBe("completed");
  });

  it("pauses for approval, runs the other calls, then resumes from saved state", async () => {
    const executed: string[] = [];
    const remove = tool({
      name: "delete_forever",
      effect: "irreversible",
      category: () => "permanent_delete",
      label: () => "Deleting Old notes",
      question: () => "Delete Old notes permanently?",
      execute: async () => {
        executed.push("delete");
        return { ok: true, content: "deleted" };
      },
    });
    const look = tool({
      name: "look",
      execute: async () => {
        executed.push("look");
        return { ok: true, content: "looked" };
      },
    });
    const model = scripted([
      { text: "", toolCalls: [call("a", "delete_forever"), call("b", "look")] },
      { text: "Deleted.", toolCalls: [] },
    ]);
    const paused = await runHarnessLoop(
      emptyLoopState([user("delete it")]),
      deps({ callModel: model.caller, tools: [remove, look] }),
    );
    expect(paused.status).toBe("paused");
    if (paused.status !== "paused") return;
    expect(paused.pending).toMatchObject({
      kind: "approval",
      toolCallId: "a",
      question: "Delete Old notes permanently?",
      category: "permanent_delete",
    });
    expect(executed).toEqual(["look"]);

    // A server restart: the state goes through JSON and back.
    const saved = JSON.parse(JSON.stringify(paused.state));
    const resumed = await runHarnessLoop(
      saved,
      deps({ callModel: model.caller, tools: [remove, look] }),
      { kind: "approval", allowed: true },
    );
    expect(resumed.status).toBe("completed");
    expect(executed).toEqual(["look", "delete"]);
    const ids = resumed.state.messages
      .filter((m) => m.role === "tool")
      .map((m) => (m as { tool_call_id: string }).tool_call_id);
    expect(ids.sort()).toEqual(["a", "b"]);
  });

  it("does not ask when the policy allows, and tells the model when the user says no", async () => {
    const executed: string[] = [];
    const settings = tool({
      name: "change_settings",
      effect: "settings",
      category: () => "settings",
      execute: async () => {
        executed.push("settings");
        return { ok: true, content: "changed" };
      },
    });
    const allowed = await runHarnessLoop(
      emptyLoopState([user("dark mode")]),
      deps({
        callModel: scripted([
          { text: "", toolCalls: [call("a", "change_settings")] },
          { text: "Done.", toolCalls: [] },
        ]).caller,
        tools: [settings],
        decide: () => "allow",
      }),
    );
    expect(allowed.status).toBe("completed");
    expect(executed).toEqual(["settings"]);

    const model = scripted([
      { text: "", toolCalls: [call("a", "change_settings")] },
      { text: "Left as it was.", toolCalls: [] },
    ]);
    const paused = await runHarnessLoop(
      emptyLoopState([user("dark mode")]),
      deps({ callModel: model.caller, tools: [settings] }),
    );
    expect(paused.status).toBe("paused");
    const denied = await runHarnessLoop(
      paused.state,
      deps({ callModel: model.caller, tools: [settings] }),
      { kind: "approval", allowed: false },
    );
    expect(denied.status).toBe("completed");
    expect(executed).toEqual(["settings"]);
    const result = denied.state.messages.find((m) => m.role === "tool") as { content: string };
    expect(result.content).toContain("did not allow");
  });

  it("round-trips an ask_user question", async () => {
    const ask = tool({
      name: "ask_user",
      execute: async (args) => ({
        ok: true,
        content: "",
        pause: {
          kind: "question",
          question: String(args.question),
          options: [
            { key: "a", label: "Biology" },
            { key: "b", label: "Chemistry" },
          ],
        },
      }),
      answer: (_args, answer) => ({
        ok: true,
        content: `Chosen: ${answer.kind === "question" ? answer.choiceLabel : ""}`,
      }),
    });
    const model = scripted([
      { text: "", toolCalls: [call("q", "ask_user", { question: "Which subject?" })] },
      (messages) => ({ text: `Got ${(messages.at(-1) as { content: string }).content}`, toolCalls: [] }),
    ]);
    const paused = await runHarnessLoop(
      emptyLoopState([user("make notes")]),
      deps({ callModel: model.caller, tools: [ask] }),
    );
    expect(paused.status).toBe("paused");
    if (paused.status !== "paused") return;
    expect(paused.pending).toMatchObject({ kind: "question", question: "Which subject?", toolName: "ask_user" });
    const resumed = await runHarnessLoop(paused.state, deps({ callModel: model.caller, tools: [ask] }), {
      kind: "question",
      choiceKey: "a",
      choiceLabel: "Biology",
    });
    expect(resumed.status).toBe("completed");
    expect(resumed.state.text).toContain("Chosen: Biology");
    // The answer stays tied to its question, in the model's words and in the saved reply.
    expect(resumed.state.text).toContain('answers your question "Which subject?"');
    expect(resumed.state.answers).toMatchObject([{ toolCallId: "q", kind: "question", question: "Which subject?", label: "Biology", textAt: 0 }]);
  });

  it("says when an answer came days after its question", async () => {
    const ask = tool({
      name: "ask_user",
      execute: async () => ({ ok: true, content: "", pause: { kind: "question", question: "Which one?" } }),
    });
    const model = scripted([
      { text: "", toolCalls: [call("q", "ask_user", {})] },
      (messages) => ({ text: String((messages.at(-1) as { content: string }).content), toolCalls: [] }),
    ]);
    const paused = await runHarnessLoop(emptyLoopState([user("go")]), deps({ callModel: model.caller, tools: [ask], now: () => 1_000 }));
    if (paused.status !== "paused") throw new Error("expected a pause");
    const resumed = await runHarnessLoop(
      paused.state,
      deps({ callModel: model.caller, tools: [ask], now: () => 1_000 + 3 * 86_400_000 }),
      { kind: "question", text: "The second" },
    );
    expect(resumed.state.text).toContain("The user answered: The second");
    expect(resumed.state.text).toContain("3 days after you asked");
  });

  it("shows the model the files a tool opened after the turn's results", async () => {
    const open = tool({
      name: "open_file",
      execute: async () => ({ ok: true, content: "Shown below.", parts: [{ type: "image", mimeType: "image/png", dataUrl: "data:image/png;base64,AA" } as never] }),
    });
    let seen: unknown;
    const model = scripted([
      { text: "", toolCalls: [call("o", "open_file", {})] },
      (messages) => {
        seen = messages.slice(-2);
        return { text: "A graph.", toolCalls: [] };
      },
    ]);
    await runHarnessLoop(emptyLoopState([user("what does it show?")]), deps({ callModel: model.caller, tools: [open] }));
    expect(seen).toMatchObject([{ role: "tool" }, { role: "user", content: [{ type: "text" }, { type: "image" }] }]);
  });

  it("compacts before a turn when the compactor says so", async () => {
    const onCompacted = vi.fn();
    const model = scripted([{ text: "Sure.", toolCalls: [] }]);
    const outcome = await runHarnessLoop(
      emptyLoopState([user("one"), { role: "assistant", content: "two" }, user("three")]),
      deps({
        callModel: model.caller,
        tools: [],
        hooks: { onCompacted },
        compact: async ({ messages }) => ({
          summary: "summary",
          messages: [user("[Earlier] summary"), messages.at(-1)!],
        }),
      }),
    );
    expect(onCompacted).toHaveBeenCalledWith("summary");
    expect(model.seen[0]).toHaveLength(3);
    expect(outcome.status).toBe("completed");
  });

  it("lets a tool ask for approval mid-call and honours the stored choice", async () => {
    const runs: boolean[] = [];
    const move = tool({
      name: "move_files",
      effect: "write",
      execute: async (_args, ctx) => {
        runs.push(Boolean(ctx.approved));
        if (!ctx.approved)
          return {
            ok: false,
            content: "",
            pause: { kind: "approval", question: "Move 3 desktop files?", category: "bridge_files" },
          };
        return { ok: true, content: "moved" };
      },
    });
    const script = () =>
      scripted([
        { text: "", toolCalls: [call("m", "move_files")] },
        { text: "Moved.", toolCalls: [] },
      ]);
    const shared = script();
    const paused = await runHarnessLoop(
      emptyLoopState([user("tidy")]),
      deps({ callModel: shared.caller, tools: [move] }),
    );
    expect(paused.status).toBe("paused");
    expect(runs).toEqual([false]);
    const resumed = await runHarnessLoop(
      paused.state,
      deps({ callModel: shared.caller, tools: [move] }),
      { kind: "approval", allowed: true },
    );
    expect(resumed.status).toBe("completed");
    expect(runs).toEqual([false, true]);

    runs.length = 0;
    const allowed = await runHarnessLoop(
      emptyLoopState([user("tidy")]),
      deps({
        callModel: script().caller,
        tools: [move],
        decide: ({ effect, category }) => (effect === "read" || effect === "write" || category === "bridge_files" ? "allow" : "ask"),
      }),
    );
    expect(allowed.status).toBe("completed");
    expect(runs).toEqual([false, true]);
  });

  it("runs ask_user once before pausing", async () => {
    let executions = 0;
    const ask = tool({
      name: "ask_user",
      execute: async () => {
        executions += 1;
        return { ok: true, content: "", pause: { kind: "question", question: "Which?" } };
      },
    });
    const outcome = await runHarnessLoop(
      emptyLoopState([user("go")]),
      deps({
        callModel: scripted([{ text: "", toolCalls: [call("q", "ask_user")] }]).caller,
        tools: [ask],
      }),
    );
    expect(outcome.status).toBe("paused");
    expect(executions).toBe(1);
  });

  it("keeps the last eight widgets in the state, each at its point in the reply, so the saved reply shows them again", async () => {
    const draw = tool({
      name: "show_widget",
      execute: async (args: { title: string }) => ({ ok: true, content: "shown", widget: { title: args.title, html: "<p>" + args.title + "</p>" } }),
    });
    const shown: string[] = [];
    const titles = Array.from({ length: 9 }, (_, index) => String(index + 1));
    const model = scripted([
      { text: "First, ", toolCalls: titles.map((n) => call("w" + n, "show_widget", { title: "W" + n })) },
      { text: "here they are.", toolCalls: [] },
    ]);
    const outcome = await runHarnessLoop(
      emptyLoopState([user("draw")]),
      deps({ callModel: model.caller, tools: [draw], hooks: { onWidget: (widget) => shown.push(widget.title) } }),
    );
    expect(shown).toEqual(titles.map((n) => "W" + n));
    expect(outcome.state.widgets).toEqual(titles.slice(1).map((n) => ({ id: "w" + n, title: "W" + n, html: "<p>W" + n + "</p>", textAt: "First, ".length })));
  });
});

describe("a tool that never returns", () => {
  it("becomes a tool error after the limit, and its artifact is told to stop", async () => {
    let toldToStop = false;
    const hung = tool({
      name: "hang",
      execute: (_args, ctx) =>
        new Promise(() => {
          ctx.signal.addEventListener("abort", () => { toldToStop = true; });
        }),
    });
    const model = scripted([
      { text: "", toolCalls: [call("c1", "hang")] },
      (messages) => {
        expect(messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "c1" });
        expect(String((messages.at(-1) as { content: string }).content)).toMatch(/did not finish within/);
        return { text: "It took too long.", toolCalls: [] };
      },
    ]);
    const outcome = await runHarnessLoop(
      emptyLoopState([user("go")]),
      deps({ callModel: model.caller, tools: [hung], toolLimitMs: 20 }),
    );
    expect(outcome.status).toBe("completed");
    expect(toldToStop).toBe(true);
  });
});

describe("a turn that goes on in the next request", () => {
  const parts = (more: string): Script => [
    { text: "The first ha", toolCalls: [], finishReason: "goes_on", goesOn: true } as ModelTurn,
    { text: more, toolCalls: [], finishReason: "stop" } as ModelTurn,
  ];

  it("joins its words where they were cut", async () => {
    const model = scripted(parts("lf and the rest."));
    const outcome = await runHarnessLoop(emptyLoopState([user("Go")]), deps({ callModel: model.caller, tools: [] }));
    expect(outcome.state.text).toBe("The first half and the rest.");
    expect(model.count()).toBe(2);
  });

  it("lets what the person added in between", async () => {
    let once = false;
    const model = scripted(parts("lf."));
    const checkpoint = () => (once ? undefined : ((once = true), { steers: [{ text: "And in Spanish" }] }));
    await runHarnessLoop(emptyLoopState([user("Go")]), deps({ callModel: model.caller, tools: [], hooks: { checkpoint } }));
    expect(model.seen[1]!.at(-1)).toMatchObject({ role: "user", content: expect.stringContaining("And in Spanish") });
  });
});
