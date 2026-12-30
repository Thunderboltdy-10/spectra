// @vitest-environment jsdom

import type { ReactNode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearThreadCache } from "../data/thread-cache";
import { ChatShell } from "../pages/chat-shell";

const mocks = vi.hoisted(() => {
  const router = { push: vi.fn(), replace: vi.fn() };
  const store = {
    openObjects: [],
    closePresentation: vi.fn(),
  };
  const useStore = Object.assign(
    (selector: (state: typeof store) => unknown) => selector(store),
    { getState: () => store },
  );
  return {
    router,
    searchParams: new URLSearchParams(),
    useStore,
    runOptions: {
      current: null as {
        onDataChanged?: () => Promise<unknown> | unknown;
      } | null,
    },
    getThreads: vi.fn(),
    getOverview: vi.fn(),
    getThread: vi.fn(),
    getResultCards: vi.fn(),
    postSpectra: vi.fn(),
    run: vi.fn(),
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
    trash: vi.fn(),
    restore: vi.fn(),
    placement: { current: null as { node: { nodeId: string } } | null },
  };
});

vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: null }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => mocks.searchParams,
  usePathname: () => "/home",
}));

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
  useQuery: () => undefined,
  useMutation: () => Object.assign(vi.fn(), { withOptimisticUpdate: () => vi.fn() }),
}));
vi.mock("next/dynamic", () => ({
  default: () => () => null,
}));

vi.mock("sonner", () => ({
  toast: {
    error: mocks.toastError,
    success: mocks.toastSuccess,
    message: vi.fn(),
  },
}));

vi.mock("@/stores/spectra-context-store", () => ({
  useSpectraContextStore: mocks.useStore,
}));

vi.mock("../events", () => ({
  spectraBus: {
    emit: vi.fn(),
    on: vi.fn(() => () => {}),
    handle: vi.fn(() => () => {}),
  },
}));

vi.mock("../data/api", () => ({
  getSpectraThreads: mocks.getThreads,
  getSpectraOverview: mocks.getOverview,
  getSpectraThread: mocks.getThread,
  getSpectraResultCards: mocks.getResultCards,
  getSpectraArtifact: vi.fn(),
  getSpectraRunDetail: vi.fn(),
  postSpectra: mocks.postSpectra,
}));

vi.mock("../organization/tree-client", () => ({
  useTreePlacement: () => mocks.placement.current,
  useTreeActions: () => ({ trash: mocks.trash, restore: mocks.restore }),
}));

vi.mock("../settings/preference-store", () => ({
  useSpectraPreferences: () => ({ preferences: { ai: { runtime: "spectra" } }, replace: vi.fn() }),
}));

vi.mock("../commands/application-dispatcher", () => ({
  createApplicationCommandDispatcher: () => vi.fn(),
}));

vi.mock("../hooks/use-spectra-context", () => ({
  useSpectraContext: () => ({
    composerThread: null,
    setComposerThread: vi.fn(),
    open: [],
    setVisibleArtifactIds: vi.fn(),
    setActiveWorkspaceContext: vi.fn(),
  }),
}));

vi.mock("../ai/use-spectra-run", () => ({
  useSpectraRun: (options: {
    onDataChanged?: () => Promise<unknown> | unknown;
  }) => {
    mocks.runOptions.current = options;
    return {
      cards: [],
      liveExchange: null,
      submitting: false,
      activeRunId: null,
      run: mocks.run,
      stop: vi.fn(),
      steer: vi.fn(),
      retry: vi.fn(),
      revise: vi.fn(),
      onCardAction: vi.fn(),
    };
  },
}));

vi.mock("../components/conversation-surface", () => ({
  ConversationSurface: ({
    empty,
    loadError,
    detail,
    loading,
    onChoice,
  }: {
    empty: ReactNode;
    loadError?: ReactNode;
    detail?: { messages?: Array<{ _id: string; content: string }> } | null;
    loading?: boolean;
    onChoice?: (choice: {
      title: string;
      key: string;
      clarificationId: string;
      choiceMessageId: string;
      executionId: string;
    }) => void;
  }) => (
    <div data-testid="conversation-surface">
      {loading ? <div>Loading conversation</div> : null}
      {!loading && loadError ? loadError : null}
      {!loading && !detail ? empty : null}
      {detail?.messages?.map((message) => (
        <p key={message._id}>{message.content}</p>
      ))}
      {onChoice ? (
        <button
          type="button"
          onClick={() =>
            onChoice({
              title: "Student",
              key: "student",
              clarificationId: "clarification-1",
              choiceMessageId: "message-1",
              executionId: "run-1",
            })
          }
        >
          Answer saved question
        </button>
      ) : null}
    </div>
  ),
}));

// The thread column's browser reads live threads; one row stands in for it.
vi.mock("../threads/threads-view", () => ({
  ThreadsBrowser: ({ onChoose }: { onChoose: (thread: { _id: string; title: string }) => void }) => (
    <button type="button" onClick={() => onChoose({ _id: "saved-thread", title: "Saved conversation" })}>
      Saved conversation
    </button>
  ),
}));

vi.mock("../components/command-bar", () => ({
  CommandBar: () => <div data-testid="command-bar" />,
}));

vi.mock("../components/context-controls", () => ({
  GlobalSearch: () => <button type="button">Search artifact</button>,
}));

vi.mock("../components/composer-artifact-dock", () => ({
  ComposerArtifactDock: () => null,
}));

vi.mock("../components/artifact-studio-shell", () => ({
  StudioSplitPlaceholder: () => null,
  useArtifactStudioState: () => ({
    activeArtifact: null,
    activeArtifactId: null,
    dirtyIds: new Set<string>(),
    isOpen: false,
    mode: "split",
    tabs: [],
    closeStudio: vi.fn(),
    openSplit: vi.fn(),
    openTab: vi.fn(),
    activateTab: vi.fn(),
    closeTab: vi.fn(),
    setDirty: vi.fn(),
  }),
}));

vi.mock("../collaboration/follow", () => ({
  disengageFollow: vi.fn(),
  isProgrammaticFollowOpen: () => false,
}));

vi.mock("../collaboration/follow-ai", () => ({
  disengageFollowAi: vi.fn(),
  isProgrammaticOpen: () => false,
}));

vi.mock("../motion", () => ({
  CrossfadeText: ({ value }: { value: string }) => <span>{value}</span>,
}));

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  // Room for the header's commands, as on a desktop window.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200);
  mocks.searchParams = new URLSearchParams();
  // Home's address changes in the browser (chat-shell.tsx, replaceHomeAddress), not through the router.
  window.history.replaceState(null, "", "/");
  vi.spyOn(window.history, "replaceState").mockClear();
  clearThreadCache();
  mocks.getThreads.mockReset();
  mocks.getOverview.mockReset();
  mocks.getThread.mockReset();
  mocks.getResultCards.mockResolvedValue({ resultCards: [] });
  mocks.getThreads.mockResolvedValue({ threads: [] });
  mocks.getOverview.mockResolvedValue({ workspaces: [], artifacts: [] });
  mocks.run.mockReset();
  mocks.toastError.mockReset();
  mocks.runOptions.current = null;
  mocks.placement.current = null;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ChatShell load states", () => {
  it("loads only catalogs needed for chat context", async () => {
    render(<ChatShell />);
    await waitFor(() => expect(mocks.getOverview).toHaveBeenCalledWith(undefined, false, false));
  });

  it("does not turn an initial chat read failure into a welcome state", async () => {
    mocks.getOverview.mockRejectedValueOnce(new Error("gateway unavailable"));
    render(<ChatShell />);

    expect(await screen.findByText("Threads could not load")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText(/Bring a half-formed question/)).toBeNull();
  });

  it("keeps an old-thread read failure retryable and separate from a missing thread", async () => {
    mocks.searchParams = new URLSearchParams("threadId=old-thread");
    mocks.getThread.mockRejectedValueOnce(new Error("gateway unavailable"));
    render(<ChatShell />);

    expect(
      await screen.findByText("This thread could not load"),
    ).toBeTruthy();
    expect(addressed()).not.toContain("/home");
  });

  it("answers a clarification in its existing conversation", async () => {
    mocks.searchParams = new URLSearchParams("threadId=saved-thread");
    mocks.getThread.mockResolvedValueOnce({
      thread: { _id: "saved-thread", title: "Saved conversation" },
      messages: [],
      traces: [],
    });
    render(<ChatShell />);

    fireEvent.click(await screen.findByRole("button", { name: "Answer saved question" }));

    await waitFor(() =>
      expect(mocks.run).toHaveBeenCalledWith(
        "Student",
        [],
        expect.objectContaining({
          threadId: "saved-thread",
          clarificationId: "clarification-1",
          choiceMessageId: "message-1",
          executionId: "run-1",
        }),
      ),
    );
    expect(addressed()).not.toContain("/home");
  });

  it("does not start a new chat when a clarification has lost its thread", async () => {
    render(<ChatShell />);

    fireEvent.click(await screen.findByRole("button", { name: "Answer saved question" }));

    expect(mocks.run).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith(
      expect.stringContaining("no longer linked to a conversation"),
    );
  });

  it("sends a confirmed missing thread back to Home", async () => {
    mocks.searchParams = new URLSearchParams("threadId=deleted-thread");
    mocks.getThread.mockResolvedValueOnce(null);
    render(<ChatShell />);

    await waitFor(() =>
      expect(addressed()).toContain("/home"),
    );
    expect(screen.queryByText("Threads could not load")).toBeNull();
  });

  it.each(["context", "conversation"] as const)("keeps the last loaded messages visible when a background %s refresh fails", async (scope) => {
    mocks.searchParams = new URLSearchParams("threadId=old-thread");
    mocks.getThread.mockResolvedValue({
      thread: { _id: "old-thread", title: "Saved conversation" },
      messages: [{ _id: "message-1", content: "Keep this message visible." }],
      traces: [],
    });
    render(<ChatShell />);

    expect(await screen.findByText("Keep this message visible.")).toBeTruthy();
    if (scope === "context") mocks.getOverview.mockRejectedValueOnce(new Error("gateway unavailable"));
    else mocks.getThread.mockRejectedValueOnce(new Error("gateway unavailable"));

    await act(async () => {
      await mocks.runOptions.current?.onDataChanged?.();
    });

    expect(
      await screen.findByText(scope === "context" ? "Your artifact could not load" : "This thread could not refresh"),
    ).toBeTruthy();
    expect(screen.getByText("Keep this message visible.")).toBeTruthy();
    expect(screen.queryByText(/New conversation/)).toBeNull();
  });

  it("restores focus to the runs trigger after closing history", async () => {
    render(<ChatShell />);
    const trigger = screen.getByRole("button", { name: "Runs" });
    trigger.focus();
    fireEvent.click(trigger);
    expect(await screen.findByRole("heading", { name: "Runs" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Close runs" }));

    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("does not let an older route load overwrite a newer conversation", async () => {
    const oldLoad = deferred<{
      thread: { _id: string; title: string };
      messages: Array<{ _id: string; content: string }>;
      traces: [];
    }>();
    const newLoad = deferred<{
      thread: { _id: string; title: string };
      messages: Array<{ _id: string; content: string }>;
      traces: [];
    }>();
    mocks.searchParams = new URLSearchParams("threadId=old-thread");
    mocks.getThread.mockImplementation((id: string) =>
      id === "old-thread" ? oldLoad.promise : newLoad.promise,
    );
    const view = render(<ChatShell />);
    await waitFor(() =>
      expect(mocks.getThread).toHaveBeenCalledWith("old-thread"),
    );

    mocks.searchParams = new URLSearchParams("threadId=new-thread");
    await act(async () => {
      view.rerender(<ChatShell />);
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(mocks.getThread).toHaveBeenCalledWith("new-thread"),
    );

    await act(async () => {
      newLoad.resolve({
        thread: { _id: "new-thread", title: "New conversation" },
        messages: [{ _id: "new-message", content: "New route wins." }],
        traces: [],
      });
      await newLoad.promise;
    });
    expect(await screen.findByText("New route wins.")).toBeTruthy();

    await act(async () => {
      oldLoad.resolve({
        thread: { _id: "old-thread", title: "Old conversation" },
        messages: [{ _id: "old-message", content: "Stale route loses." }],
        traces: [],
      });
      await oldLoad.promise;
    });
    await waitFor(() => expect(screen.getByText("New route wins.")).toBeTruthy());
    expect(screen.queryByText("Stale route loses.")).toBeNull();
  });
});

describe("ChatShell thread actions", () => {
  function openSavedChat() {
    mocks.searchParams = new URLSearchParams("threadId=saved-thread");
    mocks.getThread.mockResolvedValue({
      thread: { _id: "saved-thread", title: "Saved conversation" },
      messages: [{ _id: "message-1", content: "Hello" }],
      traces: [],
    });
    return render(<ChatShell />);
  }

  it("keeps the rename open and says so when saving the name fails", async () => {
    openSavedChat();
    fireEvent.click(await screen.findByRole("button", { name: "Rename thread" }));
    const field = screen.getByRole("textbox", { name: "Thread name" });
    fireEvent.change(field, { target: { value: "Exam prep" } });
    mocks.postSpectra.mockRejectedValueOnce(new Error("network down"));
    await act(async () => {
      fireEvent.keyDown(field, { key: "Enter" });
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "Could not rename this thread. Try again.",
      ),
    );
    expect(screen.getByRole("textbox", { name: "Thread name" })).toBeTruthy();
  });

  it("does not save an empty thread name", async () => {
    openSavedChat();
    fireEvent.click(await screen.findByRole("button", { name: "Rename thread" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Thread name" }), {
      target: { value: "   " },
    });
    const save = screen.getByRole("button", { name: "Save name" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(save);
    expect(mocks.postSpectra).not.toHaveBeenCalled();
  });

  it("reports a pin that did not save", async () => {
    openSavedChat();
    mocks.postSpectra.mockRejectedValueOnce(new Error("network down"));
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Pin thread" }));
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "Could not pin this thread. Try again.",
      ),
    );
  });

  it("moves the open thread to the Trash, returns Home, and can undo", async () => {
    mocks.placement.current = { node: { nodeId: "node-1" } };
    mocks.trash.mockResolvedValue({ trashed: [] });
    mocks.restore.mockResolvedValue({ restored: [] });
    openSavedChat();
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Delete thread" }));
      await Promise.resolve();
    });

    expect(mocks.trash).toHaveBeenCalledWith(["node-1"]);
    await waitFor(() =>
      expect(addressed()).toContain("/home"),
    );
    const [message, options] = mocks.toastSuccess.mock.calls.at(-1)!;
    expect(message).toBe("Thread moved to Trash.");
    await act(async () => {
      options.action.onClick();
      await Promise.resolve();
    });
    expect(mocks.restore).toHaveBeenCalledWith(["node-1"]);
    await waitFor(() =>
      expect(addressed()).toContain("/home?threadId=saved-thread"),
    );
  });
});

/** The addresses Home moved to, in order. */
function addressed() {
  return vi.mocked(window.history.replaceState).mock.calls.map((call) => String(call[2]));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe("ChatShell primary conversation hydration", () => {
  const saved = (id = "saved-thread") => ({
    thread: { _id: id, title: "Saved conversation" },
    messages: [{ _id: "saved-message", content: "Saved answer is available." }],
    traces: [],
  });

  it.each([false, true])("keeps the current conversation when its row is chosen in the thread column (refresh failure=%s)", async (refreshFailure) => {
    mocks.searchParams = new URLSearchParams("threadId=saved-thread");
    mocks.getThreads.mockResolvedValue({ threads: [{ _id: "saved-thread", title: "Saved conversation", messageCount: 2 }] });
    mocks.getThread.mockResolvedValue(saved());
    render(<ChatShell />);
    expect(await screen.findByText("Saved answer is available.")).toBeTruthy();
    if (refreshFailure) {
      mocks.getThread.mockRejectedValueOnce(new Error("temporary read failure"));
      await act(async () => { await mocks.runOptions.current?.onDataChanged?.(); });
      expect(await screen.findByText("This thread could not refresh")).toBeTruthy();
    }
    const reads = mocks.getThread.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Show threads" }));
    for (let attempt = 0; attempt < 2; attempt++) {
      fireEvent.click(await screen.findByRole("button", { name: /Saved conversation/ }));
      expect(screen.getByText("Saved answer is available.")).toBeTruthy();
      expect(mocks.getThread).toHaveBeenCalledTimes(reads);
      expect(mocks.router.replace).not.toHaveBeenCalled();
      expect(addressed()).toEqual([]);
    }
  });

  it("starts and renders the selected conversation before slow catalogs finish", async () => {
    const overview = deferred<{ workspaces: []; artifacts: [] }>();
    const threads = deferred<{ threads: [] }>();
    mocks.searchParams = new URLSearchParams("threadId=saved-thread");
    mocks.getOverview.mockReturnValueOnce(overview.promise);
    mocks.getThreads.mockReturnValueOnce(threads.promise);
    mocks.getThread.mockResolvedValue(saved());
    render(<ChatShell />);
    expect(screen.getByText("Opening thread…")).toBeTruthy();
    try {
      expect(await screen.findByText("Saved answer is available.")).toBeTruthy();
      expect(screen.getByText("Saved conversation")).toBeTruthy();
      expect(screen.queryByText("Loading conversation")).toBeNull();
      expect(mocks.getThread).toHaveBeenCalledWith("saved-thread");
    } finally {
      await act(async () => { overview.resolve({ workspaces: [], artifacts: [] }); threads.resolve({ threads: [] }); });
    }
  });

  it("keeps the saved conversation available when supplementary context fails and can retry it", async () => {
    mocks.searchParams = new URLSearchParams("threadId=saved-thread");
    mocks.getOverview.mockRejectedValueOnce(new Error("context unavailable"));
    mocks.getThread.mockResolvedValue(saved());
    render(<ChatShell />);
    expect(await screen.findByText("Saved answer is available.")).toBeTruthy();
    expect(await screen.findByText("Your artifact could not load")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("Your artifact could not load")).toBeNull());
    expect(screen.getByText("Saved answer is available.")).toBeTruthy();
    expect(addressed()).not.toContain("/home");
  });

  it("shows a primary read failure without waiting for supplementary context", async () => {
    const overview = deferred<{ workspaces: []; artifacts: [] }>();
    mocks.searchParams = new URLSearchParams("threadId=saved-thread");
    mocks.getOverview.mockReturnValueOnce(overview.promise);
    mocks.getThread.mockRejectedValueOnce(new Error("conversation unavailable"));
    render(<ChatShell />);
    try {
      expect(await screen.findByText("This thread could not load")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    } finally { await act(async () => { overview.resolve({ workspaces: [], artifacts: [] }); }); }
  });

  it("does not publish a late catalog failure into the next selected conversation", async () => {
    const overview = deferred<{ workspaces: []; artifacts: [] }>();
    mocks.searchParams = new URLSearchParams("threadId=old-thread");
    mocks.getOverview.mockReturnValueOnce(overview.promise);
    mocks.getThread.mockImplementation(async (id: string) => saved(id));
    const view = render(<ChatShell />);
    try {
      expect(await screen.findByText("Saved answer is available.")).toBeTruthy();
      mocks.searchParams = new URLSearchParams("threadId=new-thread");
      await act(async () => { view.rerender(<ChatShell />); });
      await waitFor(() => expect(mocks.getThread).toHaveBeenCalledWith("new-thread"));
      await act(async () => { overview.reject(new Error("old context unavailable")); });
      expect(screen.getByText("Saved answer is available.")).toBeTruthy();
      expect(screen.queryByText("Your artifact could not load")).toBeNull();
      expect(screen.queryByText("This thread could not load")).toBeNull();
    } finally { overview.resolve({ workspaces: [], artifacts: [] }); }
  });
});
