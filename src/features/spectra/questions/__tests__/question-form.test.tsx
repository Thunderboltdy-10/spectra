// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { QuestionPart } from "../../../../../shared/questions";
import type { CalendarItem } from "../../calendar/domain/model";
import { plannedOn } from "../day-plan";
import { approvalAnswer, approvalPart } from "../approval";
import { QuestionForm } from "../question-form";

afterEach(cleanup);

const options = [
  { key: "a", label: "Elasticity" },
  { key: "b", label: "Taxes" },
  { key: "c", label: "Trade" },
];

let asked = 0;
function show(parts: QuestionPart[], allowText = true) {
  const onSubmit = vi.fn();
  render(<QuestionForm questionKey={`asked-${(asked += 1)}`} parts={parts} allowText={allowText} busy={false} onSubmit={onSubmit} />);
  return onSubmit;
}
const send = () => fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
const ownWords = () => {
  fireEvent.click(screen.getByRole("button", { name: "Or write your own answer" }));
  return screen.getByRole("textbox", { name: "Your answer" });
};

describe("answering one question", () => {
  it("sends the option with a note", () => {
    const onSubmit = show([{ id: "q1", kind: "choice", prompt: "Topic?", options }]);
    // Nothing to send before there is an answer, only rows to press.
    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Taxes" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: " only VAT " } });
    send();
    expect(onSubmit).toHaveBeenCalledWith({ answers: [{ id: "q1", keys: ["b"], text: "only VAT" }] });
  });

  it("keeps what was written when an option is picked after it", () => {
    show([{ id: "q1", kind: "choice", prompt: "Topic?", options }]);
    fireEvent.change(ownWords(), { target: { value: "Both" } });
    fireEvent.click(screen.getByRole("radio", { name: "Taxes" }));
    expect((screen.getByRole("textbox", { name: "Note" }) as HTMLTextAreaElement).value).toBe("Both");
  });

  it("sends words of their own instead of an option, only where they are allowed", () => {
    const onSubmit = show([{ id: "q1", kind: "choice", prompt: "Topic?", options }]);
    const box = ownWords();
    fireEvent.change(box, { target: { value: "All of it" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith({ answers: [{ id: "q1", text: "All of it" }] });
    cleanup();
    show([{ id: "q1", kind: "choice", prompt: "Topic?", options }], false);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Or write your own answer" })).toBeNull();
  });

  it("takes several, and lets one go again", () => {
    const onSubmit = show([{ id: "q1", kind: "several", prompt: "Topics?", options }]);
    for (const name of ["Elasticity", "Trade", "Taxes", "Elasticity"]) fireEvent.click(screen.getByRole("checkbox", { name }));
    send();
    expect(onSubmit).toHaveBeenCalledWith({ answers: [{ id: "q1", keys: ["c", "b"] }] });
  });

  it("answers yes or no with one press", () => {
    const onSubmit = show([{ id: "q1", kind: "confirm", prompt: "Move them?", options: [{ key: "yes", label: "Move them" }, { key: "no", label: "Leave them" }] }], false);
    fireEvent.click(screen.getByRole("button", { name: "Leave them" }));
    expect(onSubmit).toHaveBeenCalledWith({ answers: [{ id: "q1", keys: ["no"] }] });
  });

  it("shows every choice a permission brings as a row, and one press answers", () => {
    const allow: QuestionPart = {
      id: "q1",
      kind: "choice",
      prompt: "Delete notes.txt?",
      options: [
        { key: "allow", label: "Allow" },
        { key: "allow-always", label: "Allow, and don't ask again", description: "Deleting files in this project" },
        { key: "deny", label: "Don't allow" },
      ],
    };
    const onSubmit = show([allow], false);
    expect(screen.getAllByRole("button").map((row) => row.getAttribute("data-decision"))).toEqual(["allow", "allow-always", "deny"]);
    fireEvent.click(screen.getByRole("button", { name: /don't ask again/ }));
    expect(onSubmit).toHaveBeenCalledWith({ answers: [{ id: "q1", keys: ["allow-always"] }] });
  });

  it("leaves half written words out of a yes or no", () => {
    const onSubmit = show([approvalPart("Delete it?")]);
    fireEvent.change(ownWords(), { target: { value: "Archive it" } });
    fireEvent.click(screen.getByRole("button", { name: "Don't allow" }));
    expect(onSubmit).toHaveBeenCalledWith({ answers: [{ id: "q1", keys: ["deny"] }] });
  });

  it("starts an amount and an order as they stand", () => {
    const amount = show([{ id: "q1", kind: "amount", prompt: "How many?", min: 5, max: 40, start: 15 }]);
    send();
    expect(amount).toHaveBeenCalledWith({ answers: [{ id: "q1", amount: 15 }] });
    cleanup();
    const order = show([{ id: "q1", kind: "order", prompt: "First?", options }]);
    fireEvent.click(screen.getByRole("button", { name: "Move Trade up" }));
    send();
    expect(order).toHaveBeenCalledWith({ answers: [{ id: "q1", keys: ["a", "c", "b"] }] });
  });
});

describe("asking for an OK", () => {
  it("is allowed only by the rows that say so", () => {
    expect(approvalPart("Change it?", "Allow Library changes in this thread").options).toEqual([
      { key: "allow", label: "Allow" },
      { key: "always", label: "Allow in this thread", description: "Library changes" },
      { key: "deny", label: "Don't allow" },
    ]);
    // What waits for their own press says what the press does.
    expect(approvalPart("Send it?", undefined, [{ key: "allow", label: "Send" }, { key: "deny", label: "Don't send" }]).options!.map((option) => option.label)).toEqual(["Send", "Don't send"]);
    expect(approvalAnswer({ id: "q1", keys: ["allow"] })).toEqual({ kind: "allow" });
    expect(approvalAnswer({ id: "q1", keys: ["always"] })).toEqual({ kind: "allow", always: true });
    expect(approvalAnswer({ id: "q1", keys: ["deny"] })).toEqual({ kind: "deny" });
    expect(approvalAnswer({ id: "q1", text: " Allow it for Ana only " })).toEqual({ kind: "deny", text: "Allow it for Ana only" });
    expect(approvalAnswer(undefined)).toEqual({ kind: "deny" });
  });
});

describe("a short form", () => {
  it("is sent once, without the questions left open", () => {
    const onSubmit = show([
      { id: "q1", kind: "choice", prompt: "How strict?", options },
      { id: "q2", kind: "text", prompt: "Leave out?" },
    ]);
    const button = screen.getByRole("button", { name: "Send answers" });
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Trade" }));
    fireEvent.click(button);
    expect(onSubmit).toHaveBeenCalledWith({ answers: [{ id: "q1", keys: ["c"] }] });
  });
});

describe("changing an answer", () => {
  it("starts from what was said before, so one change keeps the rest", () => {
    const onSubmit = vi.fn();
    const parts: QuestionPart[] = [
      { id: "q1", kind: "choice", prompt: "How strict?", options },
      { id: "q2", kind: "text", prompt: "Leave out?" },
    ];
    render(<QuestionForm questionKey="k" parts={parts} said={[{ id: "q1", keys: ["a"] }, { id: "q2", text: "Trade" }]} allowText busy={false} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole("radio", { name: "Taxes" }));
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
    expect(onSubmit).toHaveBeenCalledWith({ answers: [{ id: "q1", keys: ["b"] }, { id: "q2", text: "Trade" }] });
  });
});

describe("an answer that could not be sent", () => {
  const ask = (questionKey: string, part: QuestionPart) => render(<QuestionForm questionKey={questionKey} parts={[part]} allowText busy={false} onSubmit={() => undefined} />);

  it("still stands there when its question comes back, and in no other question", () => {
    const part: QuestionPart = { id: "q1", kind: "choice", prompt: "Which topic?", options };
    ask("back", part);
    fireEvent.change(ownWords(), { target: { value: "Something on tariffs" } });
    send();
    cleanup();
    ask("other", part);
    expect(screen.queryByDisplayValue("Something on tariffs")).toBeNull();
    cleanup();
    ask("back", part);
    expect(screen.getByDisplayValue("Something on tariffs")).toBeTruthy();
  });

  it("never comes back with a yes already pressed", () => {
    const part = approvalPart("Send the letter?");
    ask("ok", part);
    fireEvent.click(screen.getByText("Allow"));
    cleanup();
    const { container } = ask("ok", part);
    expect(container.querySelector("[aria-checked='true'], [aria-pressed='true'], [data-picked]")).toBeNull();
  });
});

describe("what a day already holds", () => {
  const at = (time: string) => new Date(`2027-03-02T${time}:00`).getTime();
  const item = (id: string, from: string, to?: string, more: Partial<CalendarItem> = {}) =>
    ({ id, title: id, startAt: at(from), ...(to ? { endAt: at(to) } : {}), allDay: false, status: "active", ...more }) as CalendarItem;

  it("says which things a time runs into, in the day's order", () => {
    const plan = plannedOn([item("Tennis", "18:00", "19:00"), item("Class", "09:00", "10:00"), item("Holiday", "00:00", undefined, { allDay: true })], "2027-03-02", "18:30", 60);
    expect(plan.map(({ title, from, clashes }) => [title, from, clashes])).toEqual([["Class", "09:00", false], ["Tennis", "18:00", true]]);
  });

  it("does not clash with what ends as it starts", () => {
    expect(plannedOn([item("Class", "09:00", "10:00")], "2027-03-02", "10:00")[0]!.clashes).toBe(false);
    expect(plannedOn([item("Class", "09:00", "10:00")], "2027-03-02")[0]!.clashes).toBe(false);
  });
});
