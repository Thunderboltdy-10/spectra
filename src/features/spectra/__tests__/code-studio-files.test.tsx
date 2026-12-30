// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeStudio } from "../components/code-studio";
import { CodeHomeContext, runsHere, wordsOf, type CodeHome } from "../components/code/code-home";
import { CodeInItsPlace } from "../components/code/in-its-place";
import { projectFromVisual } from "../components/code/turn-into-project";
import { StudioContractProvider, type StudioContract } from "../components/studio-contract";
import { keptCodePath, normalizeCodeContent } from "../code/model";
import { workPreview } from "../artifacts/work-preview";
import { presentArtifact } from "../artifacts/presentation";
import { widgetArtifactArgs } from "../widgets/widget-artifact";
import { shownFormat } from "../../../../shared/saved-visual";
import { applyCodeEdits } from "../ai/harness/authoring/code";
import { codeContentSchema } from "../artifacts/schemas";
import { CodeYjsAdapter } from "../work/models/yjs/code-adapter";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ push }) }));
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
  artifactId: "code-1",
  type: "code",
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

describe("CodeStudio file operations", () => {
  it("adds a file from the Files rail", async () => {
    let latest: unknown = null;
    function Host() {
      const [content, setContent] = useState<unknown>(
        normalizeCodeContent({
          runtime: "none",
          files: [{ id: "file-1", path: "index.js", source: "console.log(1);" }],
          entryFileId: "file-1",
        }),
      );
      return (
        <CodeHomeContext value="code"><StudioContractProvider value={contract}>
          <CodeStudio
            artifactId="code-1"
            artifacts={[]}
            title="Code"
            content={content}
            onChange={(next) => {
              latest = next;
              setContent(next);
            }}
            readOnly={false}
            synchronizationReady
          />
        </StudioContractProvider></CodeHomeContext>
      );
    }
    render(<Host />);

    // A single-file project starts with the Files rail closed.
    fireEvent.click(screen.getByRole("button", { name: "Show files" }));
    fireEvent.click(screen.getAllByRole("button", { name: /Add file/ })[0]!);
    const path = await screen.findByPlaceholderText("src/chart.tsx");
    fireEvent.change(path, { target: { value: "src/util.js" } });
    fireEvent.keyDown(path, { key: "Enter" });

    await waitFor(() =>
      expect(
        normalizeCodeContent(latest).files.map((file) => file.path),
      ).toEqual(["index.js", "src/util.js"]),
    );
    expect(screen.queryByPlaceholderText("src/chart.tsx")).toBeNull();
  });

  // In a side panel there is no Files rail. New file and Rename still work:
  // the workbar offers them and the path form opens above the editor.
  function PanelHost({ onContent }: { onContent: (next: unknown) => void }) {
    const [content, setContent] = useState<unknown>(
      normalizeCodeContent({
        runtime: "none",
        files: [{ id: "file-1", path: "index.js", source: "console.log(1);" }],
        entryFileId: "file-1",
      }),
    );
    return (
      <CodeHomeContext value="code"><StudioContractProvider value={{ ...contract, surface: "panel" }}>
        <CodeStudio
          artifactId="code-1"
          artifacts={[]}
          title="Code"
          content={content}
          onChange={(next) => {
            onContent(next);
            setContent(next);
          }}
          readOnly={false}
          synchronizationReady
        />
      </StudioContractProvider></CodeHomeContext>
    );
  }

  async function chooseWorkbarAction(name: string, tab?: string) {
    if (tab) {
      await act(async () => {
        fireEvent.click(screen.getByRole("tab", { name: tab }));
      });
    }
    const direct = screen.queryByRole("button", { name });
    if (direct) {
      fireEvent.click(direct);
      return;
    }
    const more = screen.getAllByRole("button", { name: /More/ })[0]!;
    await act(async () => {
      fireEvent.keyDown(more, { key: "Enter" });
    });
      await act(async () => {
      fireEvent.click(await screen.findByRole("menuitem", { name: new RegExp(name) }));
    });
  }

  it("adds a file in a side panel, without the Files rail", async () => {
    let latest: unknown = null;
    render(<PanelHost onContent={(next) => (latest = next)} />);
    expect(screen.queryByRole("button", { name: /Add file/ })).toBeNull();

    await chooseWorkbarAction("New file", "Files");
    const path = await screen.findByPlaceholderText("src/chart.tsx");
    fireEvent.change(path, { target: { value: "src/util.js" } });
    fireEvent.keyDown(path, { key: "Enter" });

    await waitFor(() =>
      expect(normalizeCodeContent(latest).files.map((file) => file.path)).toEqual(["index.js", "src/util.js"]),
    );
    expect(screen.queryByPlaceholderText("src/chart.tsx")).toBeNull();
  });

  it("renames the open file in a side panel", async () => {
    let latest: unknown = null;
    render(<PanelHost onContent={(next) => (latest = next)} />);

    await chooseWorkbarAction("Rename", "Files");
    const path = await screen.findByDisplayValue("index.js");
    fireEvent.change(path, { target: { value: "main.js" } });
    fireEvent.keyDown(path, { key: "Enter" });

    await waitFor(() => expect(normalizeCodeContent(latest).files.map((file) => file.path)).toEqual(["main.js"]));
  });
});

describe("a code project in the Library", () => {
  const page = { runtime: "browser", files: [{ id: "a", path: "index.html", source: "<main>hi</main>" }], entryFileId: "a", visualisation: { enabled: true, openMode: "split" } };
  const notes = { id: "r", path: "README.md", source: "# What it is" };

  function show(content: unknown, { home = "library", visual = false }: { home?: CodeHome; visual?: boolean } = {}) {
    const studio = <CodeStudio artifactId="code-1" artifacts={[]} title="Code" content={content} onChange={() => undefined} readOnly={false} synchronizationReady visual={visual} />;
    return render(
      <CodeHomeContext value={home}>
        <StudioContractProvider value={contract}>
          <CodeInItsPlace artifactId="code-1" title="Code" content={content} visual={visual}>{studio}</CodeInItsPlace>
        </StudioContractProvider>
      </CodeHomeContext>,
    );
  }

  it("has its README, or the file someone chose, beside an app that can be started", () => {
    const read = (content: object) => wordsOf(normalizeCodeContent(content))?.path ?? null;
    const starts = (content: object) => runsHere(normalizeCodeContent(content));
    expect([starts(page), read(page)]).toEqual([true, null]);
    expect(read({ ...page, files: [...page.files, notes] })).toBe("README.md");
    expect(read({ ...page, files: [...page.files, notes], shows: "index.html" })).toBe("README.md");
    expect(read({ ...page, shows: "gone.md" })).toBeNull();
    const rust = { runtime: "none", files: [{ id: "b", path: "main.rs", source: "fn main() {}" }, notes] };
    expect([starts(rust), read(rust)]).toEqual([false, "README.md"]);
    // One in a folder is started by the computer it is on.
    expect(starts({ ...page, project: { id: "p", computer: "Desk" } })).toBe(false);
  });

  it("never shows its code there, and opens it on the Code page", async () => {
    // Someone had the code open here before the two were parted.
    window.localStorage.setItem("spectra:code-surface:code-1", "split");
    const { container } = show({ runtime: "none", files: [{ id: "b", path: "main.rs", source: "fn main() {}" }, notes], entryFileId: "b" });
    expect((await screen.findAllByRole("tab", {}, { timeout: 10_000 })).map((tab) => tab.textContent)).toEqual(["App", "README"]);
    fireEvent.click(screen.getByRole("tab", { name: "README" }));
    expect(await screen.findByText("What it is")).toBeTruthy();
    expect(container.querySelector(".cm-editor")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open in Code" }));
    expect(push).toHaveBeenLastCalledWith(expect.stringMatching(/^\/code/));
    expect(push.mock.lastCall![0]).toContain("code-1");
  });

  it("starts only when asked", async () => {
    const { container } = show(page);
    const start = await screen.findByRole("button", { name: "Start" }, { timeout: 10_000 });
    expect(container.querySelector("iframe")).toBeNull();
    fireEvent.click(start);
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
  });

  it("shows a visual saved from a chat as itself alone", () => {
    const saved = widgetArtifactArgs({ title: "Waves", html: "<svg></svg><script>1</script>" });
    const { container } = show(saved.content, { visual: true });
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(container.querySelector(".cm-editor")).toBeNull();
    expect(screen.queryByRole("button", { name: /^(Files|Settings|Import files|Open in Code|Start)$/ })).toBeNull();
    const work = { blueprintKey: "code", createdFrom: { contextSummary: saved.contextSummary } };
    expect(presentArtifact(work).label).toBe("Visual");
    expect(presentArtifact({ blueprintKey: "code" }).label).toBe("Code project");
    // One is told apart by how it was saved, so ones from before are visuals too.
    expect(shownFormat({ ...work, createdFrom: { contextSummary: "Saved from a Spectra widget as code (browser runtime): only code keeps its script interactive." } })).toBe("visual");
    // A project made from it has the same file, and is no visual.
    const made = projectFromVisual(saved.content);
    expect(made.files.map((file) => file.source)).toEqual(normalizeCodeContent(saved.content).files.map((file) => file.source));
    expect(runsHere(made)).toBe(true);
  });

  it("is drawn on its card by words, never by markup", () => {
    const card = (content: object) => workPreview("code", content);
    expect(card({ ...page, files: [{ id: "a", path: "index.html", source: "<!doctype html><body><div></div></body>" }] })).toBeNull();
    expect(card(page)).toMatchObject({ kind: "text", heading: "hi" });
    expect(card({ runtime: "none", files: [{ id: "b", path: "main.rs", source: "fn main() {}" }, notes], entryFileId: "b" })).toMatchObject({ kind: "text", heading: "What it is" });
    expect(card({ ...page, project: { id: "p", computer: "Desk" } })).toBeNull();
  });

  it("opens one from before the two were joined exactly as it was kept", () => {
    const old = { runtime: "react", runtimeVersion: "spectra-react-es2022-v2", entryFileId: "f", files: [{ id: "f", path: "App.tsx", language: "typescript", source: "export default () => null", lineIds: ["f:line:1"] }], visualisation: { enabled: true, title: "T", openMode: "source" } };
    const now = normalizeCodeContent(old);
    expect(now).toMatchObject(old);
    expect("shows" in now || "project" in now).toBe(false);
    expect(codeContentSchema.safeParse(now).success).toBe(true);
    expect([runsHere(now), wordsOf(now)]).toEqual([true, null]);
    expect(codeContentSchema.safeParse(normalizeCodeContent({ ...old, shows: "App.tsx", project: { id: "p", computer: "Desk" } })).success).toBe(true);
  });

  it("keeps what is shown through live editing", () => {
    const adapter = new CodeYjsAdapter();
    const content = normalizeCodeContent({ ...page, files: [...page.files, notes], shows: "README.md" });
    expect(adapter.project(adapter.createDocument(content))).toMatchObject({ shows: "README.md" });
  });

  it("is never given a file with passwords or keys, by a person or the AI", () => {
    for (const path of [".env", "server/.env.local", ".ENV", "a/id_rsa", "cert.pem", ".npmrc"]) {
      expect(() => keptCodePath(path)).toThrow(/never kept/);
      expect(() => applyCodeEdits(page, [{ op: "write_file", path, source: "KEY=1" }])).toThrow(/never kept/);
      expect(() => applyCodeEdits(page, [{ op: "rename_file", path: "index.html", to: path }])).toThrow(/never kept/);
    }
    for (const path of [".env.example", "src/environment.ts", "keyboard.ts"]) expect(keptCodePath(path)).toBe(path);
  });

  it("lets the AI choose what is shown, and follows a new name", () => {
    const shown = applyCodeEdits({ ...page, files: [...page.files, notes] }, [{ op: "set_shown", path: "README.md" }, { op: "rename_file", path: "README.md", to: "docs/about.md" }]);
    expect(shown.shows).toBe("docs/about.md");
    expect(applyCodeEdits(shown, [{ op: "set_shown" }]).shows).toBeUndefined();
  });
});
