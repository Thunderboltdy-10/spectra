import { describe, expect, it, vi } from "vitest";
import { computerAskTool, computerStepLabel, openCodeTool } from "../tools/computer";
import type { ComputerPort, HarnessSession } from "../tools/shared";
import type { ToolContext } from "../types";
import { partsOf } from "../../../../../../shared/questions";

const ctx: ToolContext = { signal: new AbortController().signal, runId: "run", toolCallId: "call" };

type Known = { artifactId: string; title: string; projectId?: string; computer?: string; copyId?: string };
function session(over: { computer?: Partial<ComputerPort> | null; known?: Known | null; offers?: Array<{ provider: "codex" | "claude"; label: string }>; helper?: boolean; codingKnown?: boolean } = {}) {
  const openProject = vi.fn(async (choice: object) => ({ projectId: "p-new" in choice ? "p" : "p1", name: "new" in choice ? String((choice as { new: string }).new) : "Snake game" }));
  const keep = vi.fn(async () => ({ artifactId: "a1", title: "Snake game" }));
  const made = {
    titles: new Map([["a1", { title: "Snake game", type: "code" }]]),
    helper: over.helper,
    coding: { known: over.codingKnown ?? false, text: () => "THE GUIDE" },
    computer:
      over.computer === null
        ? undefined
        : { where: () => ({ id: "c1", name: "Laptop" }), projects: () => [{ projectId: "p1", name: "Snake game" }], open: () => undefined, openProject, ...over.computer },
    backend: { codeProjects: { find: async () => over.known ?? null, keep, offers: async () => over.offers ?? [] } },
  } as unknown as HarnessSession;
  return { tool: openCodeTool(made), ask: computerAskTool(), openProject, keep };
}

describe("opening a code project", () => {
  it("opens one that is there by its name, and gives the guide only to who doesn't have it", async () => {
    const { tool, openProject, keep } = session();
    const opened = await tool.execute({ project: "snake GAME" }, ctx);
    expect(openProject).toHaveBeenCalledWith({ projectId: "p1" });
    expect(opened).toMatchObject({ ok: true, doneLabel: "Opened *Snake game*", content: expect.stringContaining("THE GUIDE") });
    expect(keep).toHaveBeenCalledOnce();
    expect((await session({ codingKnown: true }).tool.execute({ project: "Snake game" }, ctx)).content).not.toContain("THE GUIDE");
  });

  it("begins a new one without asking for a folder", async () => {
    const { tool, openProject } = session();
    expect(await tool.execute({ new: "Flash quiz" }, ctx)).toMatchObject({ ok: true, artifacts: [{ id: "a1", action: "created" }] });
    expect(openProject).toHaveBeenCalledWith({ new: "Flash quiz" });
  });

  it("opens a helper's own copy, and says when it is open already", async () => {
    const copy = session({ known: { artifactId: "a1", title: "Snake game", projectId: "p1", copyId: "k1" } });
    await copy.tool.execute({ project: "a1" }, ctx);
    expect(copy.openProject).toHaveBeenCalledWith({ projectId: "p1", copyId: "k1" });
    const open = session({ computer: { open: () => ({ projectId: "p1", name: "Snake game" }) } });
    expect((await open.tool.execute({ project: "Snake game" }, ctx)).content).toContain("open already");
    expect(open.openProject).not.toHaveBeenCalled();
  });

  it("says where a project is when it is on another computer, and what there is when it isn't known", async () => {
    const far = session({ known: { artifactId: "a9", title: "Old site", projectId: "p9", computer: "Desk" } });
    expect(await far.tool.execute({ project: "Old site" }, ctx)).toMatchObject({ ok: false, content: expect.stringContaining("another computer (Desk)") });
    expect(await session().tool.execute({ project: "Nothing" }, ctx)).toMatchObject({ ok: false, content: expect.stringContaining('"Snake game"') });
  });

  it("lets Spectra's own model do a project that runs in Spectra itself", async () => {
    const { tool } = session({ computer: null, known: { artifactId: "code-9", title: "Pendulum" } as Known, offers: [{ provider: "claude", label: "Claude" }] });
    const answer = await tool.execute({ project: "Pendulum" }, ctx);
    expect(answer.pause).toBeUndefined();
    expect(answer.content).toContain("lives in Spectra itself");
  });

  it("offers Codex or Claude from Spectra's own model, or says how to connect one", async () => {
    const { tool } = session({ computer: null, offers: [{ provider: "claude", label: "Claude" }] });
    const asked = await tool.execute({ new: "Site" }, ctx);
    expect(asked.pause).toMatchObject({ kind: "question", options: [{ key: "claude", label: "Go on with Claude" }] });
    const answered = await tool.answer!({ new: "Site" }, { kind: "question", choiceKey: "claude" } as never);
    expect(answered).toMatchObject({ ok: true, content: expect.stringContaining('{"new":"Site"}') });
    // The page answers in the part it was asked in.
    expect(await tool.answer!({ new: "Site" }, { kind: "question", parts: [{ id: "q1", keys: ["claude"] }] } as never)).toMatchObject({ ok: true });
    expect(await tool.answer!({ new: "Site" }, { kind: "question", text: "no" } as never)).toMatchObject({ ok: false });
    expect(await session({ computer: null }).tool.execute({ new: "Site" }, ctx)).toMatchObject({ ok: false, content: expect.stringContaining("press the island's icon") });
    // A helper has nobody to ask.
    expect((await session({ computer: null, helper: true, offers: [{ provider: "claude", label: "Claude" }] }).tool.execute({ new: "Site" }, ctx)).pause).toBeUndefined();
  });

  it("takes one of the two, never both or neither", () => {
    const { tool } = session();
    expect(() => tool.parse!({})).toThrow();
    expect(() => tool.parse!({ project: "a", new: "b" })).toThrow();
  });
});

describe("what the program asks on their computer", () => {
  const command = { id: "q", what: "command" as const, title: "npm test", keep: true };
  const said = async (choiceKey?: string, text?: string) => (await session().ask.answer!(command as never, { kind: "question", choiceKey, text } as never)).content;

  it("is one question with plain answers, and only a clear yes is a yes", async () => {
    const { pause } = await session().ask.execute(command as never, ctx);
    expect(pause).toMatchObject({ question: "Run *npm test*?", options: [{ key: "allow" }, { key: "allow-thread" }, { key: "deny" }] });
    expect(JSON.parse(await said("allow-thread"))).toEqual({ decision: "allow-thread" });
    const pressed = async (keys: string[]) => JSON.parse((await session().ask.answer!(command as never, { kind: "question", parts: partsOf(pause as never).map((part) => ({ id: part.id, keys })) } as never)).content);
    expect(await pressed(["allow"])).toEqual({ decision: "allow" });
    expect(await pressed(["allow-thread"])).toEqual({ decision: "allow-thread" });
    expect(await pressed(["deny"])).toEqual({ decision: "deny" });
    for (const other of [await said(undefined, "yes please"), await said("allowed"), await said()]) expect(JSON.parse(other)).toEqual({ decision: "deny" });
  });

  it("offers not to ask again where the computer says for what, in its words", async () => {
    const kept = { ...command, title: "rm old.txt", again: "Deleting files in this project" };
    const { pause } = await session().ask.execute(kept as never, ctx);
    expect(pause).toMatchObject({ options: [{ key: "allow" }, { key: "allow-always", label: "Don't ask again", description: "Deleting files in this project, from now on" }, { key: "deny" }] });
    expect(JSON.parse(await said("allow-always"))).toEqual({ decision: "allow-always" });
    // The gravest ones offer neither.
    expect((await session().ask.execute({ ...command, keep: false } as never, ctx)).pause).toMatchObject({ options: [{ key: "allow" }, { key: "deny" }] });
  });

  it("says what a command is for before the command", async () => {
    const asked = { ...command, about: "Install what the game needs.", title: "npm install" };
    expect((await session().ask.execute(asked as never, ctx)).pause).toMatchObject({ question: "Install what the game needs?\nThe command: *npm install*" });
    expect((await session().ask.execute({ ...command, reason: "Needs the internet" } as never, ctx)).pause).toMatchObject({ question: expect.stringMatching(/^Needs the internet\?\n/) });
  });

  it("is asked for a helper as for its chat, never refused for it", async () => {
    expect((await session({ helper: true }).ask.execute(command as never, ctx)).pause).toMatchObject({ options: [{ key: "allow" }, { key: "allow-thread" }, { key: "deny" }] });
  });

  it("gives the program's own questions back by their words", async () => {
    const asked = { id: "q", what: "question", title: "", questions: [{ question: "Which colour?", choices: [{ label: "Blue" }, { label: "Red" }] }, { question: "Its name?", choices: [] }] };
    const { pause } = await session().ask.execute(asked as never, ctx);
    expect((pause as { parts: Array<{ id: string }> }).parts.map((part) => part.id)).toEqual(["part-1", "part-2"]);
    const answer = await session().ask.answer!(asked as never, { kind: "question", parts: [{ id: "part-1", keys: ["option-2"] }, { id: "part-2", text: "Snake" }] } as never);
    expect(JSON.parse(answer.content)).toEqual({ decision: "allow", answers: { "Which colour?": "Red", "Its name?": "Snake" } });
  });
});

describe("a step on their computer", () => {
  it("is one short line", () => {
    expect(computerStepLabel({ kind: "command", title: "npm  test\n*now*" } as never)).toBe("Running *npm test now*");
    expect(computerStepLabel({ kind: "edit", title: "", files: [{ path: "a.ts" }, { path: "b.ts" }] } as never)).toBe("Changing 2 files");
    expect(computerStepLabel({ kind: "edit", title: "", files: [{ path: "a.ts" }] } as never)).toBe("Changing *a.ts*");
    expect(computerStepLabel({ kind: "command", title: "npm test", state: "denied" } as never)).toBe("Didn't run *npm test*");
    expect(computerStepLabel({ kind: "search", title: "**/*" } as never)).toBe("Looking through the files");
    expect(computerStepLabel({ kind: "other", title: "" } as never)).toBe("Using a tool");
  });
});
