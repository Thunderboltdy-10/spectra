import { describe, expect, it } from "vitest";
import type { ArtifactLiveValue } from "../artifact-yjs-model";
import { formatBeats } from "../format-beats";

const document = (blocks: Array<Record<string, unknown>>) => ({ title: "Notes", tags: [], content: { blocks } }) as ArtifactLiveValue;
const plain = { id: "a", type: "paragraph", text: "Light makes sugar.", inlineContent: [{ kind: "text", text: "Light makes sugar." }] };

describe("an edit that only changes how words look", () => {
  it("selects the words and presses the button for them", () => {
    const bold = { ...plain, inlineContent: [{ kind: "text", text: "Light makes " }, { kind: "text", text: "sugar", format: { bold: true } }, { kind: "text", text: "." }] };
    const beats = formatBeats(document([plain]), document([bold]))!;
    expect(beats[0]).toMatchObject({ focusPath: "/content/blocks/0/text", selectionStart: 12, selectionEnd: 17 });
    expect(beats[0]!.press).toBeUndefined();
    expect(beats[1]!.press).toBe("Bold");
    expect(beats.at(-1)!.value).toEqual(document([bold]));
  });

  it("uses the whole paragraph for a style, an alignment and a list", () => {
    const press = (after: Record<string, unknown>) => formatBeats(document([plain]), document([after]))!.flatMap((beat) => beat.press ?? [])[0];
    expect(press({ ...plain, type: "heading", attrs: { level: 2 } })).toBe("Style");
    expect(press({ ...plain, attrs: { paragraphFormat: { alignment: "center" } } })).toBe("Alignment");
    expect(press({ ...plain, attrs: { list: { format: "decimal", level: 0 } } })).toBe("Numbered list");
    expect(press({ ...plain, type: "list" })).toBe("Bulleted list");
  });

  it("leaves an edit that also writes, adds or removes to the writing", () => {
    expect(formatBeats(document([plain]), document([{ ...plain, text: "Light makes energy." }]))).toBeNull();
    expect(formatBeats(document([plain]), document([plain, { ...plain, id: "b" }]))).toBeNull();
    expect(formatBeats(document([plain]), document([]))).toBeNull();
    expect(formatBeats(document([plain]), document([{ ...plain, attrs: { something: "else" } }]))).toBeNull();
  });
});
