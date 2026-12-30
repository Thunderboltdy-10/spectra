// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { spectraBus } from "../events";
import { UniversalKBar } from "../components/universal-kbar";

const push = vi.fn();
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: vi.fn() } }));

vi.mock("../semantic/use-semantic", () => ({
  useSemanticSearch: () => ({ status: "idle", results: [], mode: null, degraded: null, error: null, tookMs: null, answered: null, refresh: () => {} }),
}));

const convexClient = vi.hoisted(() => ({ query: async () => null }));
const syncNow = vi.hoisted(() => async () => ({ sent: 1 }));
vi.mock("convex/react", () => ({
  useConvex: () => convexClient,
  useMutation: () => syncNow,
  useQuery: () => undefined,
}));

const indexRows = vi.hoisted(() => ({ current: [] as unknown[] }));
vi.mock("../library-index/library-index", () => ({
  libraryIndex: { open: async () => {}, catchUp: async () => {}, workNode: () => undefined },
  useIndexAnswer: (request: unknown) => (request ? indexRows.current : null),
}));
const names = vi.hoisted(() => ({ spaces: [], works: [] }));
vi.mock("../library-index/use-search-box", () => ({ useSearchNames: () => names }));

vi.mock("../administration/identity", () => ({ readIdentity: async () => null }));
vi.mock("../organization/tree-client", () => ({ useTreeActions: () => ({ move: vi.fn(async () => {}) }) }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/workspace",
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("../settings/preference-store", () => ({
  useSpectraPreferences: () => ({
    preferences: { ai: { continueCurrentConversation: false } },
    replace: vi.fn(),
  }),
}));

vi.mock("../viewport-readiness", () => ({
  requestViewportAction: async ({ navigate }: { navigate: () => void | Promise<void> }) => {
    await navigate();
    return {
      actionId: "test-action",
      targetId: "chat",
      view: "conversation",
      routeGeneration: 1,
      status: "ready",
    };
  },
}));

const openBox = () => {
  render(<UniversalKBar />);
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  return screen.getByPlaceholderText("Find anything, or ask Spectra");
};

describe("UniversalKBar", () => {
  afterEach(() => {
    cleanup();
    push.mockReset();
    indexRows.current = [];
  });

  it("opens with the shortcut and runs a command", async () => {
    render(<UniversalKBar />);
    fireEvent.keyDown(window, { key: "k" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.getByRole("dialog", { name: "Find anything" })).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText("Find anything, or ask Spectra"), { target: { value: "new conversation" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: /Start a new thread/ }));
      await Promise.resolve();
    });
    expect(push).toHaveBeenCalledWith("/home");
    expect(screen.queryByRole("dialog", { name: "Find anything" })).toBeNull();
  });

  it("goes to a setting by the words people use for it", async () => {
    const input = openBox();
    fireEvent.change(input, { target: { value: "dark mode" } });
    expect(screen.getAllByRole("option")[0]?.getAttribute("aria-label")).toBe("Theme, Settings › Appearance");
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
      await Promise.resolve();
    });
    expect(push).toHaveBeenCalledWith("/settings/appearance?setting=Theme");
  });

  it("finds Trash as the bin", async () => {
    const input = openBox();
    fireEvent.change(input, { target: { value: "bin" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
      await Promise.resolve();
    });
    expect(push).toHaveBeenCalledWith("/library?view=trash");
  });

  it("asks Spectra first when the words read as a question", () => {
    const composed = vi.fn();
    const off = spectraBus.on("island.compose", composed);
    const input = openBox();
    fireEvent.change(input, { target: { value: "what is due on friday" } });
    const options = screen.getAllByRole("option");
    const ask = options[0]!;
    expect(ask.getAttribute("aria-label")).toBe("Ask Spectra: what is due on friday");
    fireEvent.click(ask);
    expect(composed).toHaveBeenCalledWith(expect.objectContaining({ text: "what is due on friday", send: true }));
    expect(screen.queryByRole("dialog", { name: "Find anything" })).toBeNull();
    off();
  });

  it("narrows to a folder with Tab and steps back with Backspace", () => {
    indexRows.current = [{ nodeId: "f1", name: "Biology", kind: "folder", parentId: null, order: 0, updatedAt: 0 }];
    const input = openBox();
    fireEvent.change(input, { target: { value: "biology" } });
    expect(screen.getAllByRole("option")[0]?.getAttribute("aria-label")).toBe("Biology, Library");
    fireEvent.keyDown(input, { key: "Tab" });
    expect(screen.getByRole("button", { name: "Only in Biology. Press to look everywhere" })).toBeTruthy();
    expect(screen.getByPlaceholderText("Find in Biology")).toBe(input);
    fireEvent.keyDown(input, { key: "Backspace" });
    expect(screen.getByPlaceholderText("Find anything, or ask Spectra")).toBe(input);
  });

  it("tells the reader a setting changed after the box closes", async () => {
    const input = openBox();
    fireEvent.change(input, { target: { value: "continuation" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: /Turn on conversation continuation/ }));
      await Promise.resolve();
    });
    expect(screen.queryByRole("dialog", { name: "Find anything" })).toBeNull();
    expect(toastSuccess).toHaveBeenCalledWith("New messages will continue the current conversation.");
  });

  it("puts the cursor in the field a command asks for", async () => {
    const input = openBox();
    fireEvent.change(input, { target: { value: "memory" } });
    fireEvent.click(screen.getByRole("option", { name: /Update memory/ }));
    const field = await screen.findByLabelText("Memory");
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(document.activeElement).toBe(field);
    // Escape steps back to the list instead of closing the box.
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Find anything" })).toBeTruthy();
    expect(screen.queryByLabelText("Memory")).toBeNull();
  });
});
