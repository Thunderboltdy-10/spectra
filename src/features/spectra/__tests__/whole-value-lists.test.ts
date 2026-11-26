import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { whiteboardYjsAdapter } from "../work/models/yjs/structured-adapters";
import { workYjsOrigins } from "../work/models/yjs/origins";
import { normalizeWhiteboardContent } from "../whiteboard/model";

const origin = (clientId: string) => workYjsOrigins({ clientId, kind: "human" } as never).localHuman;
const board = (box: [number, number]) => normalizeWhiteboardContent({
  pages: [{ id: "p", name: "Page" }], layers: [{ id: "l", pageId: "p", name: "Layer", visible: true, locked: false }], edges: [],
  nodes: [{ id: "ink", type: "drawing", pageId: "p", layerId: "l", x: 0, y: 0, width: box[0], height: box[1], content: { box, strokes: [] } }],
});

describe("a drawing's size", () => {
  it("stays a size when two people draw in it at the same moment", () => {
    const first = whiteboardYjsAdapter.createDocument(board([40, 20]));
    const second = new Y.Doc();
    Y.applyUpdate(second, Y.encodeStateAsUpdate(first));
    whiteboardYjsAdapter.applyProjection(first, board([90, 20]), origin("a"));
    whiteboardYjsAdapter.applyProjection(second, board([140, 30]), origin("b"));
    Y.applyUpdate(first, Y.encodeStateAsUpdate(second));
    Y.applyUpdate(second, Y.encodeStateAsUpdate(first));
    const size = (doc: Y.Doc) => (whiteboardYjsAdapter.project(doc).nodes[0]!.content as { box: number[] }).box;
    expect(size(first)).toHaveLength(2);
    expect(size(first)).toEqual(size(second));
  });
});
