import { describe, expect, it } from "vitest";
import { WORK_CHAT_WAYS, workChatBlock } from "../prompt";

type Chat = Parameters<typeof workChatBlock>[0];
const work = { workId: "w1", title: "Biology IA", record: { goal: "Yeast" } };
const helper = { name: "Sources", task: "Find studies", state: "done", edits: [], askedAt: 1 };

describe("what a work's chat is told", () => {
  it("is how such a chat works, and to write down what a conversation that became one had settled", () => {
    const plain = workChatBlock({ work, role: "main", helpers: [], earlier: [] } as unknown as Chat);
    const promoted = workChatBlock({ work, role: "main", unwritten: true, helpers: [], earlier: [] } as unknown as Chat);
    expect(plain).toContain(WORK_CHAT_WAYS);
    expect(plain).not.toContain("before it became this work's chat");
    expect(promoted).toContain("before it became this work's chat");
  });

  it("names helpers to ask again, and gives a report only while it is news", () => {
    const told = (fresh: boolean) => workChatBlock({ work, role: "main", helpers: [{ ...helper, report: "Found three.", fresh }], earlier: [] } as unknown as Chat);
    expect(told(true)).toContain("Found three.");
    expect(told(false)).not.toContain("Found three.");
    expect(told(false)).toContain("to ask again by name: Sources");
  });

  it("says who works, who waits for a place, and whose question is whose to answer", () => {
    const asking = (kind: "question" | "permission") => ({ ...helper, name: "Asker", state: "asking", asks: { kind, question: "Which year?" } });
    const told = workChatBlock({ role: "chat", helpers: [{ ...helper, name: "Busy", state: "working" }, { ...helper, name: "Later", state: "waiting" }, asking("question")] } as unknown as Chat);
    expect(told).toContain("working now: Busy");
    expect(told).toContain("start by themselves: Later");
    expect(told).toMatch(/Asker waits for your answer[\s\S]*Which year\?/);
    expect(workChatBlock({ role: "chat", helpers: [asking("permission")] } as unknown as Chat)).toContain("waits for the person to allow");
    expect(workChatBlock({ role: "chat", helpers: [] })).toBe("");
  });

  it("holds a helper to its one job, and to asking rather than guessing", () => {
    const told = workChatBlock({ work, role: "helper", name: "Sources", edits: [] });
    expect(told).toContain("leave every existing one unchanged");
    expect(told).toContain("End with your report");
    expect(told).toContain("ask with ask_chat");
    expect(told).not.toContain("nobody to ask");
    expect(told).toContain("Yeast");
    expect(workChatBlock({ role: "helper", name: "Sources", edits: [] })).toContain("The chat you help");
  });

  it("gives a code project's chat and its helpers the record too", () => {
    const project = { ...work, project: true };
    expect(workChatBlock({ work: project, role: "main", helpers: [], earlier: [] })).toContain("code project \"Biology IA\"");
    for (const chat of [{ work: project, role: "main", helpers: [], earlier: [] }, { work: project, role: "helper", name: "Sounds", edits: [] }]) expect(workChatBlock(chat as unknown as Chat)).toContain("Yeast");
  });
});
