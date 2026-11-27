import { describe, expect, it } from "vitest";
import type { BringConversation } from "../backend";
import { MemoryBackend } from "../memory-backend";
import { worthReflecting } from "../memory-reflection";
import { buildHarnessTools, createSession } from "../tools";

const signal = new AbortController().signal;

function passportSetup() {
  const brought: BringConversation[] = [];
  const backend = Object.assign(new MemoryBackend(), {
    bringConversation: async (input: BringConversation) => {
      const existing = brought.some((entry) => entry.title === input.title);
      if (!existing) brought.push(input);
      return { threadId: `thread-${brought.length}`, title: input.title, existing };
    },
  });
  const session = createSession({ backend, prompt: "passport", places: [{ id: "bio" }], passport: { app: "ChatGPT" } });
  const tool = buildHarnessTools(session).find((entry) => entry.name === "bring_conversation")!;
  return { backend, session, tool, brought };
}

describe("bring_conversation", () => {
  it("exists only while reading a passport", () => {
    const backend = Object.assign(new MemoryBackend(), { bringConversation: async () => ({ threadId: "t", title: "x", existing: false }) });
    expect(buildHarnessTools(createSession({ backend, prompt: "hi" })).some((tool) => tool.name === "bring_conversation")).toBe(false);
    expect(passportSetup().tool).toBeDefined();
  });

  it("brings a conversation once, into a place from the environment", async () => {
    const { tool, session, brought } = passportSetup();
    const args = tool.parse!({ title: "Biology IA", summary: "Method written; data next.", weight: "full", placeId: "bio" });
    const ctx = { signal } as Parameters<typeof tool.execute>[1];
    expect((await tool.execute(args, ctx)).content).toContain("Brought across");
    expect((await tool.execute(args, ctx)).content).toContain("already brought");
    expect(brought).toEqual([{ title: "Biology IA", summary: "Method written; data next.", app: "ChatGPT", weight: "full", workspaceId: "bio" }]);
    expect(session.passport!.brought).toBe(1);
    expect(() => tool.parse!({ title: "X", summary: "Y", weight: "full", placeId: "nowhere" })).toThrow(/placeId/);
    expect(() => tool.parse!({ title: "X", summary: "Y", weight: "heavy" })).toThrow(/weight/);
  });

  it("stops at twelve", async () => {
    const { tool, session } = passportSetup();
    session.passport!.brought = 12;
    const outcome = await tool.execute(tool.parse!({ title: "One more", summary: "…", weight: "light" }), { signal } as Parameters<typeof tool.execute>[1]);
    expect(outcome.ok).toBe(false);
  });
});

describe("reflection after a conversation", () => {
  it("hears a short message about where work stands", () => {
    expect(worthReflecting("IA's done")).toBe(true);
    expect(worthReflecting("handed it in")).toBe(true);
    expect(worthReflecting("Essay cancelled")).toBe(true);
    expect(worthReflecting("thanks")).toBe(false);
    expect(worthReflecting("ok cool")).toBe(false);
    expect(worthReflecting("make me a quiz please")).toBe(true);
  });
});
