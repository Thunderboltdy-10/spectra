import { describe, expect, it } from "vitest";
import { WORK_CHAT_WAYS, workChatBlock } from "../prompt";

type Chat = Parameters<typeof workChatBlock>[0];
const work = { title: "Biology IA", record: { goal: "Yeast" } } as unknown as Pick<Chat, "title" | "record">;
const helper = { name: "Sources", task: "Find studies", state: "done", edits: [], askedAt: 1 };

describe("what a work's chat is told", () => {
  it("is how such a chat works, and to write down what a conversation that became one had settled", () => {
    const plain = workChatBlock({ ...work, role: "main", helpers: [], earlier: [] } as unknown as Chat);
    const promoted = workChatBlock({ ...work, role: "main", unwritten: true, helpers: [], earlier: [] } as unknown as Chat);
    expect(plain).toContain(WORK_CHAT_WAYS);
    expect(plain).not.toContain("before it became this work's chat");
    expect(promoted).toContain("before it became this work's chat");
  });

  it("names helpers to ask again, and gives a report only while it is news", () => {
    const told = (fresh: boolean) => workChatBlock({ ...work, role: "main", helpers: [{ ...helper, report: "Found three.", fresh }], earlier: [] } as unknown as Chat);
    expect(told(true)).toContain("Found three.");
    expect(told(false)).not.toContain("Found three.");
    expect(told(false)).toContain("to ask again by name: Sources");
  });

  it("holds a helper to its one job", () => {
    const told = workChatBlock({ ...work, role: "helper", name: "Sources", edits: [] } as unknown as Chat);
    expect(told).toContain("leave every existing one unchanged");
    expect(told).toContain("End with your report");
  });
});
