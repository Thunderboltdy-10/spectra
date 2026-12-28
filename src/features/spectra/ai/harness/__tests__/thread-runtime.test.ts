import { describe, expect, it } from "vitest";
import { handoffImages, HANDOFF_IMAGES, preferencesForOrigin, preferencesForThread, type RunPreferences } from "@/app/api/spectra/run/harness/environment";
import { runtimeMarks } from "@/features/spectra/ai/thread-runtime-marks";

const account: RunPreferences = {
  permissions: { mode: "ask" } as unknown as RunPreferences["permissions"], prepareWork: true,
  runtime: { provider: "spectra", reasoning: "medium", then: ["claude", "spectra"], models: { claude: "opus", codex: "gpt-5" } },
};

describe("the runtime a conversation keeps", () => {
  it("wins over the account default, with the person's model for it when none was picked", () => {
    const next = preferencesForThread(account, { provider: "claude" }, "person");
    expect(next.runtime.provider).toBe("claude");
    expect(next.runtime.model).toBe("opus");
    expect(next.runtime.then).toEqual(["claude", "spectra"]);
    expect(next.runtime.reasoning).toBe("medium");
    expect(preferencesForThread(account, { provider: "codex", model: "gpt-5-mini" }, "person").runtime.model).toBe("gpt-5-mini");
  });

  it("goes back to Spectra without a model, and leaves a schedule on Spectra", () => {
    const claude = preferencesForThread(account, { provider: "claude" }, "person");
    const back = preferencesForThread(claude, { provider: "spectra" }, "person");
    expect(back.runtime.provider).toBe("spectra");
    expect(back.runtime.model).toBeUndefined();
    const scheduled = preferencesForThread(preferencesForOrigin(account, "schedule"), { provider: "claude" }, "schedule");
    expect(scheduled.runtime.provider).toBe("spectra");
  });

  it("is the account default while the conversation has none", () => {
    expect(preferencesForThread(account, undefined, "person")).toBe(account);
  });
});

describe("a runtime taking a conversation over", () => {
  it("gets the newest earlier pictures again, up to 8 and 20 MB", () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ id: `img-${index}`, name: `p${index}.png`, size: 1_000 }));
    expect(handoffImages(many).map((image) => image.id)).toEqual(many.slice(0, HANDOFF_IMAGES.count).map((image) => image.id));
    const big = [
      { id: "a", name: "a.png", size: 15 * 1024 * 1024 },
      { id: "b", name: "b.png", size: 8 * 1024 * 1024 },
      { id: "c", name: "c.png", size: 4 * 1024 * 1024 },
    ];
    // b would pass 20 MB, so it stays named for read_attachment and the smaller c still fits.
    expect(handoffImages(big).map((image) => image.id)).toEqual(["a", "c"]);
  });
});

describe("where the conversation changed runtime", () => {
  const reply = (id: string, answeredWith?: string, finishedWith?: string) => ({
    _id: id,
    role: "assistant",
    metadata: { ...(answeredWith ? { answeredWith } : {}), ...(finishedWith ? { finishedWith } : {}) },
  });
  const ask = (id: string) => ({ _id: id, role: "user" });

  it("marks the message whose reply came from another runtime", () => {
    const marks = runtimeMarks([ask("u1"), reply("a1", "spectra"), ask("u2"), reply("a2", "claude"), ask("u3"), reply("a3", "claude")], "claude");
    expect([...marks.before]).toEqual([["u2", "claude"]]);
    expect(marks.atEnd).toBeUndefined();
  });

  it("shows a switch at once, before the next message is sent", () => {
    const messages = [ask("u1"), reply("a1", "spectra")];
    expect(runtimeMarks(messages, "claude").atEnd).toBe("claude");
    expect(runtimeMarks(messages, "spectra").atEnd).toBeUndefined();
    // Sent and not answered yet: the mark sits above the message.
    expect([...runtimeMarks([...messages, ask("u2")], "claude").before]).toEqual([["u2", "claude"]]);
  });

  it("marks nothing for replies saved before runtimes were recorded, or a reply that moved by itself", () => {
    expect(runtimeMarks([ask("u1"), reply("a1"), ask("u2"), reply("a2", "claude")], "claude").before.size).toBe(0);
    const moved = runtimeMarks([ask("u1"), reply("a1", "spectra", "Spectra")], "claude");
    expect(moved.atEnd).toBeUndefined();
  });
});
