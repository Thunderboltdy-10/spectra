// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WhiteboardStudio } from "../components/whiteboard-studio";
import {
  StudioContractProvider,
  type StudioContract,
} from "../components/artifact-studio-shell";
import { normalizeWhiteboardContent, whiteboardNodeText } from "../whiteboard/model";
import { addInkStroke } from "../whiteboard/ink-edit";

vi.mock("convex/react", () => ({ useMutation: () => vi.fn(async () => ({})) }));
let finishUpload: ((value: { assetId: string }) => void) | undefined;
vi.mock("../data/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../data/api")>()),
  getArtifactAssets: vi.fn(async () => ({ assets: [] })),
  uploadArtifactAsset: vi.fn(
    () =>
      new Promise<{ assetId: string }>((resolve) => {
        finishUpload = resolve;
      }),
  ),
}));
vi.mock("../components/artifact-studio-file-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../components/artifact-studio-file-utils")>()),
  artifactBlobSha256: vi.fn(async () => "0".repeat(64)),
}));
vi.mock("../settings/preference-store", () => ({
  useSpectraPreferences: () => ({
    preferences: { workbar: {}, writing: { smartCompletion: false } },
    hydrated: true,
    update: () => {},
    replace: () => {},
    reset: () => {},
  }),
}));

const contract: StudioContract = {
  artifactId: "board-1",
  type: "whiteboard",
  role: "edit",
  can: () => true,
  modes: [],
  readOnly: false,
  surface: "full",
  sync: { state: "saved", label: "Saved" },
  responsive: {
    minInlineSize: 320,
    preferredInlineSize: 960,
    supportsPanel: true,
    supportsTile: true,
    supportsCompact: true,
    toolbarPriorities: [],
    canvasExtent: "infinite",
  },
  density: "comfortable",
  compatibilityProfile: "spectra-native",
  fidelity: { artifact: "NATIVE" },
  inspector: { open: null, show: () => {}, hide: () => {} },
};

function sticky(id: string, text: string, x: number) {
  return { id, type: "sticky", pageId: "page-1", layerId: "layer-1", x, y: 40, width: 200, height: 160, content: { text } };
}
const initialBoard = normalizeWhiteboardContent({
  pages: [{ id: "page-1", name: "Canvas" }],
  layers: [{ id: "layer-1", pageId: "page-1", name: "Layer 1", visible: true, locked: false }],
  nodes: [sticky("mine", "Mine", 40), sticky("theirs", "Theirs", 320)],
  edges: [],
});

type Harness = { content: unknown; setContent: (next: unknown) => void };
function Host({ harness, initial = initialBoard }: { harness: Harness; initial?: typeof initialBoard }) {
  const [content, setContent] = useState<unknown>(initial);
  harness.content = content;
  harness.setContent = setContent;
  return (
    <StudioContractProvider value={contract}>
      <WhiteboardStudio artifactId="board-1" artifacts={[]} content={content} onChange={setContent} readOnly={false} />
    </StudioContractProvider>
  );
}
const nodeText = (content: unknown, id: string) =>
  whiteboardNodeText(normalizeWhiteboardContent(content).nodes.find((node) => node.id === id)!);

beforeEach(() => {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("whiteboard edits that finish after an upload", () => {
  it("keeps a collaborator's edit made while a pasted image uploads", async () => {
    const harness: Harness = { content: null, setContent: () => {} };
    render(<Host harness={harness} />);
    const canvas = document.querySelector(".whiteboard-canvas") as HTMLElement;
    const image = new File(["png"], "diagram.png", { type: "image/png" });
    fireEvent.paste(canvas, {
      clipboardData: { files: [image], getData: () => "", setData: () => undefined },
    });
    await waitFor(() => expect(finishUpload).toBeDefined());

    act(() => {
      const board = normalizeWhiteboardContent(harness.content);
      harness.setContent({
        ...board,
        nodes: board.nodes.map((node) =>
          node.id === "theirs" ? { ...node, content: { text: "Theirs, edited" } } : node,
        ),
      });
    });
    await act(async () => {
      finishUpload!({ assetId: "asset-1" });
    });

    await waitFor(() =>
      expect(normalizeWhiteboardContent(harness.content).nodes).toHaveLength(3),
    );
    expect(nodeText(harness.content, "theirs")).toBe("Theirs, edited");
  });
});

it("focuses a new text box in the double-click event on a cold board", async () => {
  const harness: Harness = { content: null, setContent: () => {} };
  const { container, getByRole } = render(<Host harness={harness} />);
  const canvas = container.querySelector<HTMLElement>(".whiteboard-canvas")!;
  const hitTest = document.elementFromPoint;
  document.elementFromPoint = () => canvas;
  try {
    fireEvent.doubleClick(canvas, { clientX: 250, clientY: 200 });
    expect(document.activeElement).toBe(getByRole("textbox", { name: "Text" }));
  } finally {
    document.elementFromPoint = hitTest;
  }
  await act(async () => {});
});

it("keeps the open subpage selected when OneNote assigns it a native key", async () => {
  const harness: Harness = { content: null, setContent: () => {} };
  const initial = structuredClone(initialBoard);
  initial.pages.push({ id: "ai-lesson", name: "New lesson", level: 2 });
  const { getByRole } = render(<Host harness={harness} initial={initial} />);
  const rail = within(getByRole("complementary", { name: "Pages" }));
  const lesson = rail.getByRole("button", { name: /New lesson/ });
  fireEvent.click(lesson);
  expect(lesson.getAttribute("aria-current")).toBe("true");
  await act(async () => {
    harness.setContent({
      ...initial,
      pages: initial.pages.map((page) => page.id === "ai-lesson" ? { ...page, id: "pg_1234567890abcdef" } : page),
    });
  });
  expect(rail.getByRole("button", { name: /New lesson/ }).getAttribute("aria-current")).toBe("true");
});

it("erases a stroke when the press lands directly on its SVG path", async () => {
  const harness: Harness = { content: null, setContent: () => {} };
  const initial = structuredClone(initialBoard);
  initial.viewport = { pageId: "page-1", x: 10, y: 0, zoom: 1 };
  const stroke = addInkStroke(initial, {
    pageId: "page-1", layerId: "layer-1", tool: "pen", color: "red", width: 2,
    points: { x: Float64Array.of(100, 200), y: Float64Array.of(100, 100) },
  });
  const { container } = render(<Host harness={harness} initial={initial} />);
  const canvas = container.querySelector<HTMLElement>(".whiteboard-canvas")!;
  const path = canvas.querySelector(".whiteboard-ink path")!;
  canvas.setPointerCapture = vi.fn();
  fireEvent.keyDown(canvas, { key: "e" });
  fireEvent(path, new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 140, clientY: 100 }));
  expect(canvas.querySelector(".whiteboard-ink path")).toBeNull();
  expect(normalizeWhiteboardContent(harness.content).nodes.some(node => node.id === stroke)).toBe(true);
  fireEvent(canvas, new MouseEvent("pointerup", { bubbles: true, button: 0, clientX: 140, clientY: 100 }));
  expect(normalizeWhiteboardContent(harness.content).nodes.some(node => node.id === stroke)).toBe(false);
  await act(async () => {});
});
