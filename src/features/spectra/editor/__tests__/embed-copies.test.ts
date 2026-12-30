import { Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { embedCopies, settleCopy } from "../embed-copies";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    text: {},
    paragraph: { group: "block", content: "text*" },
    spectraReference: { group: "block", atom: true, attrs: { embedId: { default: null }, containerId: { default: null }, containerRegionId: { default: null }, placementOperationId: { default: null }, stack: { default: null } } },
  },
});
const embed = (embedId: string, containerId = "here", more: object = {}) => schema.nodes.spectraReference!.create({ embedId, containerId, containerRegionId: "r", ...more });
const page = (...nodes: ReturnType<typeof embed>[]) => EditorState.create({ doc: schema.nodes.doc!.create(null, nodes) });
const ids = (state: { doc: { toJSON(): unknown } }) => ((state.doc.toJSON() as { content: Array<{ attrs: { embedId: string; containerId: string } }> }).content).map(({ attrs }) => `${attrs.embedId}@${attrs.containerId}`);

describe("embeds that came with a copy", () => {
  it("finds none in a page whose embeds are its own", () => {
    expect(embedCopies(page(embed("a"), embed("b")).doc, "here")).toEqual([]);
  });

  it("gives the second of two alike a record of its own, and leaves the first", () => {
    const state = page(embed("a"), embed("a"));
    const [copy, ...rest] = embedCopies(state.doc, "here");
    expect(copy).toEqual({ embedId: "a", regionId: "r", from: "here" });
    expect(rest).toEqual([]);
    expect(ids(settleCopy(state.tr, "here", copy!, "a2"))).toEqual(["a@here", "a2@here"]);
    // One of the two was deleted meanwhile: the one left keeps its record.
    const one = page(embed("a"));
    expect(settleCopy(one.tr, "here", copy!, "a2").docChanged).toBe(false);
  });

  it("makes one brought from another artifact this page's own, and takes out one that can't stand here", () => {
    const state = page(embed("a"), embed("x", "there"), embed("y", "there"));
    const copies = embedCopies(state.doc, "here");
    expect(copies.map(({ embedId, from }) => `${embedId} ${from}`)).toEqual(["x elsewhere", "y elsewhere"]);
    const { tr } = state;
    settleCopy(tr, "here", copies[0]!, "x2");
    settleCopy(tr, "here", copies[1]!, null);
    expect(ids(tr)).toEqual(["a@here", "x2@here"]);
  });

  it("settles every embed of a stack brought from elsewhere", () => {
    const state = page(embed("x", "there", { stack: [{ embedId: "y" }] }));
    const { tr } = state;
    embedCopies(state.doc, "here").forEach((copy, index) => settleCopy(tr, "here", copy, `new${index}`));
    expect(ids(tr)).toEqual(["new0@here"]);
    expect(tr.doc.firstChild!.attrs.stack).toMatchObject([{ embedId: "new1" }]);
  });
});
