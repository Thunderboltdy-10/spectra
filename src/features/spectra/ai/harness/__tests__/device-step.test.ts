import { expect, it } from "vitest";
import { emptyLoopState, runHarnessLoop, type LoopDeps, type ModelCaller } from "../loop";
import type { AnyHarnessTool, ModelTurn, ToolOutcome } from "../types";

/** A step that waits for the person's device while its worker's time runs out. */
function waiting(outcomes: ToolOutcome[]) {
  let asked = 0;
  const tool: AnyHarnessTool = {
    name: "run_python",
    description: "Python",
    parameters: { type: "object", properties: {} },
    effect: "read",
    label: () => "Running Python",
    execute: async () => outcomes[Math.min(asked++, outcomes.length - 1)]!,
  };
  return { tool, asked: () => asked };
}

function model(turns: ModelTurn[]) {
  let index = 0;
  const seen: unknown[][] = [];
  const caller: ModelCaller = async ({ messages }) => {
    seen.push(structuredClone(messages));
    return turns[Math.min(index++, turns.length - 1)]!;
  };
  return { caller, seen };
}

const deps = (callModel: ModelCaller, tool: AnyHarnessTool, more: Partial<LoopDeps> = {}): LoopDeps => ({
  systemPrompt: "test",
  tools: [tool],
  callModel,
  decide: () => "allow",
  runId: "run",
  signal: new AbortController().signal,
  ...more,
});

it("leaves a waiting step open for the next worker, which gets its answer", async () => {
  const { tool, asked } = waiting([{ ok: false, content: "", later: true }, { ok: true, content: "42" }]);
  const { caller, seen } = model([{ text: "", toolCalls: [{ id: "c1", name: "run_python", arguments: "{}" }] }, { text: "It is 42.", toolCalls: [] }]);
  const ended: string[] = [];
  const hooks = { onToolEnd: (step: { call: { id: string } }) => void ended.push(step.call.id) };
  const first = await runHarnessLoop(emptyLoopState([{ role: "user", content: "go" }]), deps(caller, tool, { hooks }));
  expect(first.status).toBe("yielded");
  expect(first.state.pendingCalls?.map(({ id }) => id)).toEqual(["c1"]);
  // Not a result yet, neither to the model nor to the person.
  expect(ended).toEqual([]);
  expect(first.state.messages.some((message) => message.role === "tool")).toBe(false);

  const second = await runHarnessLoop(structuredClone(first.state), deps(caller, tool, { hooks }));
  expect(second.status).toBe("completed");
  expect(asked()).toBe(2);
  expect(ended).toEqual(["c1"]);
  expect(seen.at(-1)).toContainEqual(expect.objectContaining({ role: "tool", tool_call_id: "c1", content: "42" }));
  expect(second.state.pendingCalls ?? []).toEqual([]);
});

it("keeps words that arrive meanwhile, and gives them after the step's answer", async () => {
  const { tool } = waiting([{ ok: false, content: "", later: true }, { ok: true, content: "42" }]);
  const { caller, seen } = model([{ text: "", toolCalls: [{ id: "c1", name: "run_python", arguments: "{}" }] }, { text: "Done.", toolCalls: [] }]);
  let said = ["And in metres, please."];
  const checkpoint = async () => {
    const steers = said.map((text) => ({ text }));
    said = [];
    return { steers };
  };
  const first = await runHarnessLoop(emptyLoopState([{ role: "user", content: "go" }]), deps(caller, tool, { hooks: { checkpoint } }));
  await runHarnessLoop(structuredClone(first.state), deps(caller, tool, { hooks: { checkpoint } }));
  const last = seen.at(-1) as Array<{ role: string; content: unknown }>;
  const answer = last.findIndex(({ role }) => role === "tool");
  const words = last.findIndex(({ role, content }) => role === "user" && JSON.stringify(content).includes("in metres"));
  expect(answer).toBeGreaterThan(0);
  expect(words).toBeGreaterThan(answer);
});
