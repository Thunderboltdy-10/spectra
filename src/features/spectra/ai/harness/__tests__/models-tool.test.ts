import { describe, expect, it, vi } from "vitest";
import { SHIPPED_FAMILIES } from "../../../../../../shared/model-families";
import { readChatModels, readModelSettings, type Standings } from "../../../../../../shared/models";
import type { HarnessBackend, ModelsRead } from "../backend";
import { MemoryBackend } from "../memory-backend";
import { buildHarnessTools, createSession } from "../tools";
import type { AnyHarnessTool, ToolContext } from "../types";

/* The AI sees which models there are and changes who answers, or gives a helper another one. */

const NOW = Date.UTC(2026, 11, 29, 12);
const HOUR = 3_600_000;
const claude: Standings["claude"] = {
  models: [{ id: "opus", label: "Opus 5.6", levels: ["low", "medium", "high"] }, { id: "sonnet", label: "Sonnet 5.6" }, { id: "haiku", label: "Haiku 5.5" }],
  windows: [{ span: "session", usedPercent: 40, resetsAt: NOW + 2 * HOUR }, { span: "week", family: "opus", usedPercent: 100, resetsAt: NOW + 30 * HOUR }],
};
const read = (over: { ai?: object; chat?: object; standings?: Standings } = {}): ModelsRead => ({
  settings: readModelSettings({ models: { main: "claude:sonnet", atLimit: ["spectra"], ...over.ai } }),
  chat: readChatModels({ models: over.chat ?? {} }),
  standings: over.standings ?? { claude },
  families: SHIPPED_FAMILIES,
  thinking: {},
});

function set(given: ModelsRead, { project, prompt = "", picks = [] }: { project?: boolean; prompt?: string; picks?: Array<{ title: string; main: string }> } = {}) {
  const changed = vi.fn(async () => {});
  const ask = vi.fn(async (job: { name: string; model?: string; simple?: boolean }) => ({ name: job.name, came: "started" as const }));
  const memory = new MemoryBackend({ timeZone: "UTC" });
  const backend = Object.assign(memory, {
    models: { read: async () => given, picks: async () => picks, set: changed },
    helpers: { read: async () => [], ask, answer: async () => "given", stop: async () => "stopped" },
    ...(project ? { code: { own: true } } : {}),
  }) as unknown as HarnessBackend;
  const tools = buildHarnessTools(createSession({ backend, prompt, now: () => NOW }));
  const run = async (name: string, args: Record<string, unknown>) => {
    const tool = tools.find((each) => each.name === name) as AnyHarnessTool;
    return tool.execute(tool.parse!(args), { signal: new AbortController().signal, runId: "r", toolCallId: "c" } as ToolContext);
  };
  return { run, changed, ask, memory, tools };
}

describe("models", () => {
  it("shows what answers, what they have, what is left and who follows, and names no model of Spectra AI", async () => {
    const { content } = await set(read({ chat: { main: "claude:opus@high" } })).run("models", { action: "look" });
    expect(content).toContain("This chat: Opus 5.6, thinking High. It can't answer now, so Sonnet 5.6 does.");
    expect(content).toContain("Helpers: the same as the chat. Simple helpers: the cheapest, now Haiku 5.5");
    expect(content).toContain("Opus 5.6 (strongest, used up until tomorrow at 18:00), Sonnet 5.6, Haiku 5.5 (cheapest)");
    expect(content).toContain("60% left this session, new at 14:00; 0% left this week for Opus");
    expect(content).toContain("ChatGPT: not seen on their computer yet, so perhaps not connected");
    expect(content).toMatch(/Spectra AI: one AI, always there\./);
    expect(content).not.toMatch(/deepseek|glm|kimi|openrouter|gemini/i);
  });

  it("changes this chat, its helpers and its level, from the next message or at once", async () => {
    const { run, changed } = set(read({ chat: { main: "claude:opus" } }));
    expect((await run("models", { action: "use", model: "haiku" })).content).toContain("Haiku 5.5, thinking Medium answers this chat from the next message on");
    await run("models", { action: "use", thinking: "High", now: true });
    await run("models", { action: "use", for: "helpers", model: "Sonnet 5.6" });
    await run("models", { action: "use", for: "simple", model: "cheapest" });
    await run("models", { action: "use", model: "settings" });
    expect(changed.mock.calls).toEqual([[{ main: "claude:haiku" }, false], [{ main: "claude:opus@high" }, true], [{ helpers: "claude/claude-sonnet-5-6" }, false], [{ simple: "cheapest" }, false], [{ main: null }, false]]);
    await expect(run("models", { action: "use", model: "gemini" })).rejects.toThrow(/none of their models.*Opus 5\.6/);
    await expect(run("models", { action: "use", model: "opus", thinking: "ultra" })).rejects.toThrow("Opus 5.6 thinks at Low, Medium, High.");
  });

  it("says when what was chosen can't answer yet", async () => {
    const { run } = set(read());
    expect((await run("models", { action: "use", model: "opus" })).content).toContain("Opus 5.6 is used up until tomorrow at 18:00");
    expect((await run("models", { action: "use", model: "chatgpt" })).content).toContain("ChatGPT hasn't been seen on their computer yet");
  });

  it("changes a default only with the words that asked for it, through the settings everything else goes through", async () => {
    const { run, memory, changed, tools } = set(read());
    await expect(run("models", { action: "default", model: "opus" })).rejects.toThrow(/only when the person asked/);
    const done = await run("models", { action: "default", model: "opus", atLimit: ["ChatGPT", "Spectra AI"], asked: "make Opus my default" });
    expect(done.content).toContain("main model: Opus 5.6");
    expect(memory.commands.at(-1)).toMatchObject({ command: "change_spectra_settings", args: { patch: { ai: { models: { main: "claude:opus", atLimit: ["codex", "spectra"] }, runtimeChosen: true } } } });
    expect(changed).not.toHaveBeenCalled();
    const tool = tools.find((each) => each.name === "models") as AnyHarnessTool;
    const effect = (args: Record<string, unknown>) => (typeof tool.effect === "function" ? tool.effect(tool.parse!(args)) : tool.effect);
    expect([effect({ action: "look" }), effect({ action: "use", model: "opus" }), effect({ action: "default", model: "opus", asked: "yes" })]).toEqual(["read", "settings", "settings"]);
  });

  it("offers a habit as a default, once there is one", async () => {
    const picks = ["TOK essay", "History essay", "Economics essay"].map((title) => ({ title, main: "claude:opus" }));
    expect((await set(read(), { picks }).run("models", { action: "use", model: "opus" })).content).toContain("in 3 other chats: \"TOK essay\"");
    expect((await set(read(), { picks: picks.slice(1) }).run("models", { action: "use", model: "opus" })).content).not.toContain("other chats");
    expect((await set(read({ ai: { main: "claude:opus" } }), { picks }).run("models", { action: "use", model: "opus" })).content).not.toContain("other chats");
  });
});

describe("a helper's model", () => {
  const job = { action: "ask", name: "Sources", task: "Find three." };
  it("is the chat's, the cheap one for a simple job, or the one that was named", async () => {
    const { run, ask } = set(read({ chat: { main: "claude:opus@high" } }));
    await run("helpers", job);
    expect((await run("helpers", { ...job, simple: true })).content).toContain("It works with Haiku 5.5");
    await run("helpers", { ...job, model: "Sonnet", thinking: "low" });
    expect(ask.mock.calls.map(([asked]) => [asked.model, asked.simple])).toEqual([["claude:opus@high", undefined], ["claude:haiku", true], ["claude:sonnet@low", undefined]]);
  });

  it("is another maker's only when the person asked for it or set it so", async () => {
    const { run, ask } = set(read());
    await expect(run("helpers", { ...job, model: "Spectra AI" })).rejects.toThrow(/only when the person asked/);
    await run("helpers", { ...job, model: "Spectra AI", asked: "let Spectra AI look for sources" });
    const said = set(read(), { prompt: "Let Spectra AI find three sources" });
    await said.run("helpers", { ...job, model: "Spectra AI" });
    expect(said.ask.mock.calls[0]![0].model).toBe("spectra");
    const own = set(read({ ai: { helpers: "spectra" } }));
    await own.run("helpers", job);
    expect([ask.mock.calls[0]![0].model, own.ask.mock.calls[0]![0].model]).toEqual(["spectra", "spectra"]);
  });

  it("never sends one without tools into a project's files", async () => {
    const { run, ask } = set(read({ ai: { simple: "spectra", helpers: "spectra" } }), { project: true });
    await run("helpers", { ...job, simple: true });
    await run("helpers", { ...job, files: true });
    expect(ask.mock.calls.map(([asked]) => asked.model)).toEqual(["claude:haiku", "claude:sonnet"]);
    await expect(run("helpers", { ...job, files: true, model: "Spectra AI", asked: "with Spectra AI" })).rejects.toThrow(/no tools for a project's files/);
  });
});
