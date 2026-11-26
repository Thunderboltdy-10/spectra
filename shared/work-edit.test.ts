import { describe, expect, it } from "vitest";
import { unedited, workEdited } from "./work-edit";

const work = (content: unknown, title = "Notes") => ({ title, content });

describe("what counts as an edit", () => {
  it("is not ids, defaults or key order", () => {
    expect(
      workEdited(
        work({ blocks: [{ type: "p", text: "Hello" }] }),
        work({ schemaVersion: 2, blocks: [{ text: "Hello", id: "b1", type: "p", attrs: { align: null, bold: false, marks: [] } }] }),
      ),
    ).toBe(false);
  });
  it("is words, order and the title", () => {
    expect(workEdited(work({ t: "a" }), work({ t: "b" }))).toBe(true);
    expect(workEdited(work({ l: ["a", "b"] }), work({ l: ["b", "a"] }))).toBe(true);
    expect(workEdited(work({ t: "a" }), work({ t: "" }))).toBe(true);
    expect(workEdited(work({ t: "a" }), work({ t: "a" }, "Other"))).toBe(true);
  });
  it("is anything it cannot read, unless identical", () => {
    const ref = (digest: string) => work({
      spectraContentRef: { version: 1, artifactId: "a", payloadRef: "p", digest: digest.repeat(64), byteLength: 9, path: "content" },
    });
    expect(workEdited(ref("a"), ref("a"))).toBe(false);
    expect(workEdited(ref("a"), ref("b"))).toBe(true);
  });
  it("leaves the date where it was", () => {
    expect(unedited(1_000)).toBe(1_001);
  });
});
