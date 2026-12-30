// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpectraRunTab } from "../../data/api";
import type { IslandTab } from "../island-model";
import { firstSentence, gist, peekLine, ReplyPeek } from "../reply-peek";
import { shortTitle } from "../island";
import { workingLine } from "../working-line";

afterEach(cleanup);

function islandTab(reply: string, card?: Partial<NonNullable<SpectraRunTab["card"]>>): IslandTab {
  const source = {
    _id: "tab-1",
    runId: "run-1",
    threadId: "thread-1",
    surface: "chat",
    createdAt: 1,
    updatedAt: 1,
    run: { _id: "run-1", status: "completed", finalSummary: reply, userPrompt: "Where are the nodes?" },
    thread: { _id: "thread-1", title: "Standing wave nodes" },
    card: card ? { _id: "card-1", runId: "run-1", status: "completed", variant: "artifact", title: "Done", actions: [], createdAt: 1, updatedAt: 1, ...card } : null,
  } as unknown as SpectraRunTab;
  return { runId: "run-1", threadId: "thread-1", title: "Standing wave nodes", state: "completed", caption: "", status: "done", side: "play", automaticSide: "play", seen: false, updatedAt: 1, source };
}

describe("the reply peek (F3)", () => {
  it("shows a plain answer as the reply", () => {
    expect(peekLine(islandTab("The **nodes** sit at whole multiples of half a wavelength."))).toEqual({
      text: "The nodes sit at whole multiples of half a wavelength.",
      works: [],
      canUndo: false,
    });
  });

  it("stands the changed work on top as a tab that lands on the change, with Undo", () => {
    const line = peekLine(
      islandTab("Added a closing sentence to Physics progress. It ties the method back to the aim.", {
        actions: [{ key: "open", label: "Open", targetType: "artifact", targetId: "doc-1" }, { key: "revert", label: "Undo this run" }],
        provenance: { artifactIds: ["doc-1"], artifactTitles: ["Physics progress"], artifactTypes: ["document"], regions: [{ artifactId: "doc-1", regionId: "block:7" }] },
      }),
    );
    expect(line).toEqual({
      text: "Added a closing sentence to Physics progress. It ties the method back to the aim.",
      works: [{ id: "doc-1", title: "Physics progress", type: "document", created: false, regionId: "block:7" }],
      canUndo: true,
    });
    const onUndo = vi.fn();
    const onShow = vi.fn();
    render(<ReplyPeek line={line!} title="Physics" visible onOpen={vi.fn()} onUndo={onUndo} onShow={onShow} />);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    fireEvent.click(screen.getByRole("button", { name: "Show Physics progress" }));
    expect(onUndo).toHaveBeenCalledOnce();
    expect(onShow).toHaveBeenCalledWith("doc-1", "block:7");
  });

  it("puts new artifact first among the tabs", () => {
    const line = peekLine(
      islandTab("I made a revision sheet from your notes.", {
        actions: [{ key: "revert", label: "Undo this run" }],
        provenance: { artifactIds: ["doc-1", "doc-2"], artifactTitles: ["Notes", "Photosynthesis sheet"], artifactTypes: ["document", "flashcards"], createdIds: ["doc-2"] },
      }),
    );
    expect(line?.works.map((work) => [work.title, work.created])).toEqual([["Photosynthesis sheet", true], ["Notes", false]]);
    expect(line?.text).toBe("I made a revision sheet from your notes.");
    const onShow = vi.fn();
    render(<ReplyPeek line={line!} title="x" visible onOpen={vi.fn()} onUndo={vi.fn()} onShow={onShow} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Photosynthesis sheet" }));
    expect(onShow).toHaveBeenCalledWith("doc-2", undefined);
  });

  it("never takes focus from where the person is typing", () => {
    const field = document.createElement("textarea");
    document.body.append(field);
    field.focus();
    render(<ReplyPeek line={{ text: "Added a sentence.", works: [{ id: "doc-1", title: "Essay", type: "document", created: false }], canUndo: true }} title="x" visible onOpen={vi.fn()} onUndo={vi.fn()} onShow={vi.fn()} />);
    const pressed = fireEvent.mouseDown(screen.getByRole("button", { name: "Show Essay" }));
    expect(pressed).toBe(false);
    expect(document.activeElement).toBe(field);
    field.remove();
  });

  it("takes the first sentence", () => {
    expect(firstSentence("Done. More follows.")).toBe("Done.");
    expect(firstSentence("No full stop here")).toBe("No full stop here");
  });
});

describe("what came of it, in a sentence or two", () => {
  it("leaves out openers that say nothing", () => {
    expect(gist("Done! I tied the introduction to your question. The method still needs Tuesday's numbers. Send them soon.")).toBe(
      "I tied the introduction to your question. The method still needs Tuesday's numbers.",
    );
    expect(gist("Done.")).toBe("Done.");
  });

  it("goes past a heading and a list to the words that sum it up", () => {
    expect(gist("What changed\n- The menu\n- The form.\nBoth pages open and the form checks the date.")).toBe("Both pages open and the form checks the date.");
    expect(gist("Ready in index.html at version 2.5 now. It opens.")).toBe("Ready in index.html at version 2.5 now. It opens.");
  });

  it("is never longer than a glance, cut on a word", () => {
    const cut = gist(`${"word ".repeat(80).trim()}.`);
    expect(cut.length).toBeLessThanOrEqual(171);
    expect(cut.endsWith("word…")).toBe(true);
    expect(gist("")).toBe("");
  });
});

describe("the card of a finished chat", () => {
  const line = { text: "Both pages open.", works: [], canUndo: false };
  const props = { line, title: "Bakery website", visible: true, onOpen: vi.fn(), onUndo: vi.fn(), onShow: vi.fn() };

  it("opens the chat with a press, and each other that finished with it", () => {
    const onOpen = vi.fn();
    const other = vi.fn();
    render(<ReplyPeek {...props} onOpen={onOpen} others={[{ runId: "r2", title: "Biology IA", onOpen: other }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Biology IA" }));
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open Bakery website" }));
    expect([onOpen.mock.calls.length, other.mock.calls.length]).toEqual([1, 1]);
  });

  it("waits until a finished work has been sealed", () => {
    vi.useFakeTimers();
    const sleeve = document.createElement("div");
    sleeve.dataset.sealing = "";
    document.body.append(sleeve);
    render(<ReplyPeek {...props} />);
    const card = document.querySelector("[data-island-peek]")!;
    expect(card.getAttribute("aria-hidden")).toBe("true");
    delete sleeve.dataset.sealing;
    act(() => void vi.advanceTimersByTime(250));
    expect(card.getAttribute("aria-hidden")).toBe("false");
    sleeve.remove();
    vi.useRealTimers();
  });
});

describe("the field's line (F4)", () => {
  it("cuts a title on a word and never follows the ellipsis with a full stop", () => {
    const cut = shortTitle("Standing wave nodes and antinodes in a closed pipe experiment");
    expect(cut.endsWith("…")).toBe(true);
    expect(cut).not.toMatch(/\S…\.|…\./);
    expect("Standing wave nodes and antinodes in a closed pipe experiment".startsWith(cut.slice(0, -1))).toBe(true);
    expect(cut.slice(0, -1).endsWith(" ")).toBe(false);
    expect(shortTitle("Short")).toBe("Short");
  });

  it("says the step it is on, with one ellipsis", () => {
    expect(workingLine("Reading **Physics progress**")).toBe("Reading Physics progress…");
    expect(workingLine("Reading Physics progress…")).toBe("Reading Physics progress…");
    expect(workingLine("")).toBe("Working…");
  });
});
