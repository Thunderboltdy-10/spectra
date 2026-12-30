// @vitest-environment jsdom
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuestionCard } from "../question-card";
import type { PendingQuestion } from "../questions";

afterEach(cleanup);

const base: PendingQuestion = { key: "k1", runId: "r1", threadId: "t1", threadTitle: "Bakery website", kind: "approval", prompt: "Delete *Old notes*?", parts: [], allowText: true };

function show(question: Partial<PendingQuestion> = {}) {
  const onAnswer = vi.fn(async () => true);
  render(<QuestionCard question={{ ...base, ...question }} index={0} count={2} visible onStep={vi.fn()} onAnswer={onAnswer} onOpenThread={vi.fn()} onLater={vi.fn()} />);
  return onAnswer;
}
const rows = () => [...document.querySelectorAll(".spectra-answer-option .spectra-answer-label")].map((row) => row.textContent);

describe("a question over the island", () => {
  it("asks for an OK in rows, whatever choices it brings, with their own words last", () => {
    const onAnswer = show({ alwaysAllow: { label: "Always allow", description: "Deleting files" } });
    expect(rows()).toEqual(["Allow", "Always allow", "Don't allow", "Or say what to do instead"]);
    fireEvent.click(screen.getByRole("button", { name: /Always allow/ }));
    expect(onAnswer).toHaveBeenCalledWith({ kind: "allow", always: true });
  });

  it("turns it down with what to do instead", () => {
    const onAnswer = show();
    fireEvent.click(screen.getByRole("button", { name: "Or say what to do instead" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Move it to the Trash" } });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    expect(onAnswer).toHaveBeenCalledWith({ kind: "deny", text: "Move it to the Trash" });
  });

  it("answers a program's question with the row that was pressed", () => {
    const onAnswer = show({
      kind: "question",
      permission: true,
      allowText: false,
      parts: [{ id: "q1", kind: "choice", prompt: "Run it?", options: [{ key: "allow", label: "Allow" }, { key: "allow-always", label: "Don't ask again" }, { key: "deny", label: "Don't allow" }] }],
    });
    expect(rows()).toEqual(["Allow", "Don't ask again", "Don't allow"]);
    expect(screen.queryByText("Skip, use your judgement")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Don't ask again" }));
    expect(onAnswer).toHaveBeenCalledWith({ kind: "answers", answers: [{ id: "q1", keys: ["allow-always"] }], attachments: undefined });
  });

  it("takes no press that was on its way to the page when it came up", () => {
    const onAnswer = show();
    const allow = screen.getByRole("button", { name: "Allow" });
    // A pointer's press counts its clicks; one from the keyboard has none and is meant.
    fireEvent(allow, createEvent.click(allow, { detail: 1 }));
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(allow);
    expect(onAnswer).toHaveBeenCalledWith({ kind: "allow" });
  });
});
