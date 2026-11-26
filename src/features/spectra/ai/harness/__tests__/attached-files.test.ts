import { describe, expect, it } from "vitest";
import { attachedFileNote, attachedFilesIn, summaryWithFiles } from "../compaction";
import type { HarnessMessage } from "../types";

const user = (content: string): HarnessMessage => ({ role: "user", content });

describe("files attached earlier in a conversation", () => {
  it("are found in messages, and in the notes of messages already folded", () => {
    const first = summaryWithFiles("They asked about a graph.", [user(`Look at this\n${attachedFileNote({ name: "graph.png", id: "att1" })}`)]);
    expect(first).toContain('- "graph.png" (file id att1)');
    const second = summaryWithFiles("They asked about a graph, then an essay.", [user(first), user(attachedFileNote({ name: "essay.pdf", id: "att2" }))]);
    expect(attachedFilesIn([user(second)])).toEqual([
      { name: "graph.png", id: "att1" },
      { name: "essay.pdf", id: "att2" },
    ]);
  });

  it("stay listed when the notes have to be cut short", () => {
    const notes = summaryWithFiles("x".repeat(5_000), [user(attachedFileNote({ name: "graph.png", id: "att1" }))], 600);
    expect(notes.length).toBeLessThanOrEqual(600);
    expect(notes).toContain("att1");
  });
});
