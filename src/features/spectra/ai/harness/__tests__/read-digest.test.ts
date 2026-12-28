import { describe, expect, it } from "vitest";
import { carriedReadsOf, readDigestOf } from "../run";
import type { AnyHarnessTool, HarnessMessage } from "../types";

const tool = (name: string, effect: AnyHarnessTool["effect"], extra: Partial<AnyHarnessTool> = {}) =>
  ({ name, effect, description: "", parameters: { type: "object" }, label: () => name, execute: async () => ({ content: "" }), ...extra }) as unknown as AnyHarnessTool;

const call = (id: string, name: string, args: object) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });

describe("readDigestOf", () => {
  const tools = [tool("search_library", "read"), tool("edit_artifact", "write"), tool("read_syllabus", "read", { carry: true }), tool("load_skill", "read", { quiet: true })];

  it("keeps each successful read once, in short, and leaves writes, carried and quiet reads out", () => {
    const long = "Essay draft (id w1). ".repeat(60);
    const messages = [
      { role: "assistant", content: "", tool_calls: [call("a", "search_library", { query: "EE" }), call("b", "edit_artifact", { id: "w1" }), call("c", "read_syllabus", { subject: "CS" }), call("d", "load_skill", {})] },
      { role: "tool", tool_call_id: "a", content: long },
      { role: "tool", tool_call_id: "b", content: "Saved" },
      { role: "tool", tool_call_id: "c", content: "Guide" },
      { role: "tool", tool_call_id: "d", content: "Skill" },
      { role: "assistant", content: "", tool_calls: [call("e", "search_library", { query: "EE" }), call("f", "search_library", { query: "IA" })] },
      { role: "tool", tool_call_id: "e", content: long },
      { role: "tool", tool_call_id: "f", content: "search_library failed: offline" },
    ] as unknown as HarnessMessage[];
    const digest = readDigestOf(tools, messages)!;
    expect(digest.split("\n")).toHaveLength(1);
    expect(digest).toMatch(/^- search_library \{"query":"EE"\}: Essay draft \(id w1\)/);
    expect(digest.length).toBeLessThan(600);
    expect(digest).not.toContain("edit_artifact");
    expect(digest).not.toContain("read_syllabus");
  });

  it("keeps every source a web search found, so a follow-up cites them instead of searching again", () => {
    const found = Array.from({ length: 6 }, (_, at) => `[source s${at}] Page ${at} — https://example.org/${at}\n${"A long snippet. ".repeat(20)}`).join("\n\n");
    const messages = [
      { role: "assistant", content: "", tool_calls: [call("w", "web_search", { query: "Kyoto protocol" })] },
      { role: "tool", tool_call_id: "w", content: found },
    ] as unknown as HarnessMessage[];
    const digest = readDigestOf([tool("web_search", "read")], messages)!;
    for (let at = 0; at < 6; at += 1) expect(digest).toContain(`[source s${at}] Page ${at} — https://example.org/${at}`);
    expect(digest).not.toContain("A long snippet");
  });

  it("is nothing when the run read nothing", () => {
    expect(readDigestOf(tools, [{ role: "user", content: "hi" }] as HarnessMessage[])).toBeUndefined();
  });
});

describe("carriedReadsOf", () => {
  const tools = [tool("read_syllabus", "read", { carry: true }), tool("read_artifact", "read", { carryLatest: 2 })];
  const reads = (...ids: string[]) =>
    ids.flatMap((id) => [
      { role: "assistant", content: "", tool_calls: [call(id, id === "guide" ? "read_syllabus" : "read_artifact", { id })] },
      { role: "tool", tool_call_id: id, content: `Text of ${id}` },
    ]) as unknown as HarnessMessage[];

  it("keeps the guide and the two artifacts read last", () => {
    expect(carriedReadsOf(tools, reads("guide", "w1", "w2", "w3")).map((read) => read.arguments)).toEqual(['{"id":"guide"}', '{"id":"w2"}', '{"id":"w3"}']);
  });

  it("puts what the run made or changed last, and not what it only named", () => {
    const touched = [
      { id: "w9", type: "document", title: "Named", action: "referenced" as const },
      { id: "w1", type: "document", title: "Changed", action: "edited" as const },
    ];
    expect(carriedReadsOf(tools, reads("w1", "w2", "w3"), touched).map((read) => read.arguments)).toEqual(['{"id":"w3"}', '{"id":"w1"}']);
  });
});
