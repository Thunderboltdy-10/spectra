import { describe, expect, it } from "vitest";
import { authorNew } from "../authoring";
import { whiteboardFromSpec } from "../authoring/whiteboard";
import type { BoardPicture, BoardRegionInput, HarnessBackend } from "../backend";
import { emptyLoopState, runHarnessLoop, type ModelCaller } from "../loop";
import { MemoryBackend } from "../memory-backend";
import { buildHarnessTools, createSession } from "../tools";
import type { HarnessMessage } from "../types";

/*
 * Looking at a board: the model asks for a page or a part of it and the
 * picture comes back as an image it sees on its next turn.
 */

const board = whiteboardFromSpec({ nodes: [{ key: "a", text: "Cell" }, { key: "b", text: "Nucleus" }], edges: [{ from: "a", to: "b" }] });

function setup() {
  const backend = new MemoryBackend({
    artifacts: [
      { id: "board-1", type: "whiteboard", title: "Biology board", content: board },
      { id: "doc-1", type: "document", title: "Essay", content: authorNew("document", { markdown: "Hello" }, { timeZone: "UTC" }).content },
    ],
  });
  const asked: Array<{ pageId: string; region?: BoardRegionInput }> = [];
  (backend as MemoryBackend & Pick<HarnessBackend, "viewBoard">).viewBoard = async (input) => {
    asked.push({ pageId: input.pageId, region: input.region });
    const frame = input.region ?? { x: 0, y: 0, width: 2400, height: 1600 };
    return {
      base64: "iVBORw0KGgo=",
      mime: "image/png",
      frame,
      whole: { x: 0, y: 0, width: 2400, height: 1600 },
      scale: input.region ? 2 : 0.4,
      width: 900,
      height: 600,
      shown: 3,
      ink: 1,
    } satisfies BoardPicture;
  };
  const session = createSession({ backend, prompt: "test" });
  return { backend, asked, tools: buildHarnessTools(session) };
}

function run(tools: ReturnType<typeof setup>["tools"], args: Record<string, unknown>) {
  const seen: HarnessMessage[][] = [];
  let step = 0;
  const caller: ModelCaller = async ({ messages }) => {
    seen.push(messages);
    step += 1;
    return step === 1 ? { text: "", toolCalls: [{ id: "c1", name: "view_board", arguments: JSON.stringify(args) }] } : { text: "Done.", toolCalls: [] };
  };
  return runHarnessLoop(emptyLoopState([{ role: "user", content: "look" }]), {
    systemPrompt: "test",
    tools,
    callModel: caller,
    policy: () => "allow",
    runId: "run",
    signal: new AbortController().signal,
  }).then(() => seen);
}

describe("view_board", () => {
  it("shows the whole page as an image and says to zoom when it is small", async () => {
    const { tools, asked } = setup();
    const seen = await run(tools, { id: "board-1" });
    const last = seen.at(-1)!;
    const tool = last.find((message) => message.role === "tool");
    expect(tool && tool.role === "tool" ? tool.content : "").toMatch(/whole page[\s\S]*hard to read/);
    const image = last.find((message) => message.role === "user" && Array.isArray(message.content));
    expect(JSON.stringify(image)).toContain("data:image/png;base64,iVBORw0KGgo=");
    expect(asked[0]?.region).toBeUndefined();
  });

  it("zooms to an object with room around it", async () => {
    const { tools, asked, backend } = setup();
    const node = (backend.artifacts.get("board-1")!.content as { nodes: Array<{ id: string; x: number; width: number }> }).nodes[0]!;
    await run(tools, { id: "board-1", node: node.id });
    expect(asked[0]?.region?.x).toBeLessThan(node.x);
    expect(asked[0]!.region!.width).toBeGreaterThan(node.width);
  });

  it("grows a tiny region and refuses what is not a board", async () => {
    const { tools, asked } = setup();
    await run(tools, { id: "board-1", region: { x: 100, y: 100, width: 10, height: 10 } });
    expect(asked[0]?.region).toEqual({ x: 75, y: 75, width: 60, height: 60 });
    const seen = await run(tools, { id: "doc-1" });
    const tool = seen.at(-1)!.find((message) => message.role === "tool");
    expect(tool && tool.role === "tool" ? tool.content : "").toMatch(/not a board/);
  });
});
