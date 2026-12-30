import { toast } from "@/components/ui/toast";
import type { CommandAttachment } from "../components/command-attachments";
import { postSpectra, type SpectraRunTab } from "../data/api";
import { threadRow } from "../questions/approval";
import type { ResultCardStreamView } from "../ai/stream-events";
import { deriveLiveDockTab } from "../runs/live-dock";
import type { SpectraRunEngine } from "./engine";
import { runTabCard, runTabSource } from "./run-tabs";
import { answersLine, asksPermission, partsOf, SKIP_QUESTION, type PartAnswer, type QuestionPart } from "../../../../shared/questions";

/*
 * Everything Spectra is waiting on the user for, as one list of questions the
 * island can show one card at a time (ISLAND.md, "Questions and approvals").
 * Two kinds of runs ask: the live harness run (its open `input`), and saved
 * runs listed in the tabs (a clarification, a choice, an approval of
 * proposed changes). Each question knows how to send its own answer.
 */

export type PendingQuestion = {
  key: string;
  runId: string;
  /** The saved message that asks it, when a saved run does. */
  messageId?: string;
  threadId: string | null;
  /** The thread's title, for "Open thread" and the screen reader. */
  threadTitle: string;
  kind: "approval" | "question";
  prompt: string;
  /** What to answer: one part, or a short form. An approval has none. */
  parts: QuestionPart[];
  allowText: boolean;
  /** Yes or no to something a program on the computer would do: there is nothing to skip. */
  permission?: boolean;
  /** What the two answers are called, when they have words of their own ("Send"). */
  said?: Array<{ key: string; label: string }>;
  /** "Allow in this thread" with what it covers on the second line. */
  alwaysAllow?: { label: string; description: string };
  /** The run wants a file. */
  file?: { accept?: string };
};

export type QuestionAnswer =
  | { kind: "allow"; always?: boolean }
  | { kind: "deny"; text?: string }
  | { kind: "answers"; answers: PartAnswer[]; attachments?: CommandAttachment[] }
  | { kind: "text"; text: string; attachments?: CommandAttachment[] }
  | { kind: "skip" };

/** The answer in the words shown afterwards. */
export function questionAnswerLabel(question: PendingQuestion, answer: QuestionAnswer) {
  switch (answer.kind) {
    case "allow":
      return question.said?.find((option) => option.key === "allow")?.label ?? "Allowed";
    case "deny":
      return answer.text?.trim() || (question.said?.find((option) => option.key === "deny")?.label ?? "Not allowed");
    case "answers":
      return answersLine(question.parts, answer.answers);
    case "text":
      return answer.text.trim();
    case "skip":
      return "Skipped";
  }
}

const approvalWords = (options: ReadonlyArray<{ key: string; label: string }>) => options.map(({ key, label }) => ({ key, label }));

type SavedOption = { key?: string | null; title: string; displayTitle?: string | null; description?: string | null };

const savedKey = (option: SavedOption, index: number) => option.key ?? `option-${index}`;

/** A question a saved run asked before parts existed. */
const savedPart = (id: string, prompt: string, options: readonly SavedOption[]): QuestionPart => ({
  id,
  kind: "choice",
  prompt,
  options: options.map((option, index) => ({ key: savedKey(option, index), label: option.displayTitle ?? option.title, description: option.description ?? undefined })),
});

const written = (prompt: string): QuestionPart[] => [{ id: "q1", kind: "text", prompt }];

/**
 * The questions the island puts over the page, and the ones that wait on their
 * thread's tab. A question whose thread is open is answered there, and until it
 * is, no other thread's question comes to stand in front of it.
 */
export function sortQuestions(questions: readonly PendingQuestion[], isOpen: (threadId: string) => boolean, isPutAside: (question: PendingQuestion) => boolean) {
  const opened = (question: PendingQuestion) => Boolean(question.threadId && isOpen(question.threadId));
  const busy = questions.some(opened);
  const others = questions.filter((question) => !opened(question));
  const waits = (question: PendingQuestion) => busy || isPutAside(question);
  return { asking: others.filter((question) => !waits(question)), waiting: [...others.filter(waits), ...questions.filter((question) => opened(question) && isPutAside(question))] };
}

/**
 * Whether only Spectra's icon can hand this waiting question back. One with a
 * tab on the rail, or whose thread is on the page, has its own place, so a
 * press on the icon opens the field: writing never waits for a question from
 * somewhere else.
 */
export const onlyOnIcon = (question: PendingQuestion, held: ReadonlySet<string>) => !question.threadId || !held.has(question.threadId);

export function pendingQuestions(engine: SpectraRunEngine | null, tabs: readonly SpectraRunTab[]): PendingQuestion[] {
  const list: PendingQuestion[] = [];
  const live = engine?.liveExchange;
  if (live?.input && live.runId) {
    const input = live.input;
    const tab = tabs.find((candidate) => candidate.runId === live.runId);
    list.push({
      key: `live:${live.runId}:${input.toolCallId}`,
      runId: live.runId,
      threadId: live.threadId ?? tab?.threadId ?? null,
      threadTitle: tab?.thread.title ?? (live.prompt.slice(0, 48) || "This conversation"),
      kind: input.kind,
      prompt: input.question,
      parts: input.kind === "question" ? partsOf(input) : [],
      allowText: input.kind === "question" && (Boolean(input.allowText) || !input.options?.length),
      permission: asksPermission(input),
      alwaysAllow: input.alwaysAllowLabel ? threadRow(input.alwaysAllowLabel) : undefined,
      ...(input.kind === "approval" && input.options?.length ? { said: approvalWords(input.options) } : {}),
    });
  }
  for (const tab of tabs) {
    if (tab.hiddenAt || tab.runId === live?.runId) continue;
    // A run paused on a question keeps it, options and all, through a reload.
    const saved = tab.harnessInput;
    if (saved) {
      list.push({
        key: `live:${tab.runId}:${saved.toolCallId}`,
        runId: tab.runId,
        threadId: tab.threadId,
        threadTitle: tab.thread.title,
        kind: saved.kind,
        prompt: saved.question,
        parts: saved.kind === "question" ? partsOf(saved) : [],
        allowText: saved.kind === "question" ? saved.allowText : true,
        permission: asksPermission(saved),
        ...(saved.kind === "approval" && saved.options.length ? { said: approvalWords(saved.options) } : {}),
      });
      continue;
    }
    const model = deriveLiveDockTab(runTabSource(tab));
    const request = model.inputRequest;
    if (!request || model.state !== "needs_input") continue;
    const messageId = "messageId" in request && typeof request.messageId === "string" ? request.messageId : undefined;
    const base = { key: `tab:${tab.runId}`, runId: tab.runId, messageId, threadId: tab.threadId, threadTitle: model.title };
    if (request.kind === "approval") {
      const targets = model.targetNames.length ? ` (${model.targetNames.join(", ")})` : "";
      list.push({ ...base, kind: "approval", prompt: `${request.prompt}${targets}`, parts: [], allowText: true });
    } else if (request.kind === "choice") {
      list.push({
        ...base,
        kind: "question",
        prompt: request.prompt,
        parts: [savedPart("q1", request.prompt, request.options)],
        allowText: true,
      });
    } else if (request.kind === "choice_batch") {
      list.push({
        ...base,
        kind: "question",
        prompt: request.questions.length === 1 ? request.questions[0].prompt : `${request.questions.length} quick questions`,
        parts: request.questions.map((question) => savedPart(question.id, question.prompt, question.options)),
        allowText: false,
      });
    } else {
      list.push({
        ...base,
        kind: "question",
        prompt: request.prompt,
        parts: written(request.prompt),
        allowText: true,
        ...(request.kind === "file" ? { file: { accept: request.accept } } : {}),
      });
    }
  }
  return list;
}

/**
 * The questions nobody has answered yet, by the keys of the answered ones.
 * Between taking an answer and going on, a run is briefly saved as "asked
 * something" without saying which question: that is the one just answered.
 */
export function stillOpen(questions: readonly PendingQuestion[], answered: readonly string[]) {
  const keys = new Set(answered);
  const runs = new Set(answered.flatMap((key) => (key.startsWith("live:") ? [key.split(":")[1]] : [])));
  return questions.filter(
    (question) => !keys.has(question.key) && !(question.messageId && keys.has(`message:${question.messageId}`)) && !(question.key === `tab:${question.runId}` && runs.has(question.runId)),
  );
}

/** Send the user's answer to whichever run asked. True when the run took it. */
export async function answerQuestion(
  engine: SpectraRunEngine,
  question: PendingQuestion,
  answer: QuestionAnswer,
  tabs: readonly SpectraRunTab[],
): Promise<boolean> {
  if (question.key.startsWith("live:")) {
    const toolCallId = question.key.split(":").slice(2).join(":");
    if (answer.kind === "allow") return engine.answer(question.runId, toolCallId, { kind: "approval", allowed: true, ...(answer.always ? { alwaysAllow: true } : {}) });
    if (answer.kind === "deny") {
      if (answer.text?.trim()) return engine.revise({ runId: question.runId } as ResultCardStreamView, answer.text);
      return engine.answer(question.runId, toolCallId, { kind: "approval", allowed: false });
    }
    // Files go along as a message to the waiting run, which takes it as the answer.
    if ((answer.kind === "answers" || answer.kind === "text") && answer.attachments?.length && question.threadId)
      return engine.run(questionAnswerLabel(question, answer), answer.attachments, { threadId: question.threadId });
    if (answer.kind === "answers") return engine.answer(question.runId, toolCallId, { kind: "question", parts: answer.answers });
    if (answer.kind === "text") return engine.answer(question.runId, toolCallId, { kind: "question", text: answer.text });
    if (answer.kind === "skip") return engine.answer(question.runId, toolCallId, { kind: "question", text: SKIP_QUESTION });
    return false;
  }

  const tab = tabs.find((candidate) => candidate.runId === question.runId);
  if (!tab) return false;
  const model = deriveLiveDockTab(runTabSource(tab));
  const request = model.inputRequest;
  const hide = async () => {
    await postSpectra({ action: "hideRunTab", runId: tab.runId }).catch(() => undefined);
  };

  if (request?.kind === "approval") {
    // A run can be waiting before its result card has reached this tab.
    const card = runTabCard(tab) ?? ({ runId: tab.runId } as ResultCardStreamView);
    if (answer.kind === "allow") {
      await engine.onCardAction(card, "confirm");
      return true;
    }
    if (answer.kind === "deny") {
      if (answer.text?.trim()) return engine.revise(card, answer.text);
      await engine.onCardAction(card, "cancel");
      return true;
    }
    if (answer.kind === "text") return engine.revise(card, answer.text);
    return false;
  }

  if (request?.kind === "choice" || request?.kind === "choice_batch") {
    const skip = answer.kind === "skip";
    const said = answer.kind === "answers" ? answer.answers : [];
    const typed = answer.kind === "text" ? answer.text : request.kind === "choice" && !said[0]?.keys?.length ? said[0]?.text ?? "" : "";
    // Words of their own go into the thread as the reply.
    if (typed.trim()) return engine.run(typed, "attachments" in answer ? answer.attachments ?? [] : [], { threadId: tab.threadId });
    let choiceKey: string;
    let response: string;
    let batchSelections: Array<{ questionId: string; choiceKey: string; choiceTitle: string }> | undefined;
    if (request.kind === "choice_batch") {
      batchSelections = request.questions.map((item) => {
        const key = said.find((entry) => entry.id === item.id)?.keys?.[0] ?? "skip";
        const option = item.options.find((candidate, index) => savedKey(candidate, index) === key);
        return { questionId: item.id, choiceKey: option?.key ?? "skip", choiceTitle: option?.title ?? "Skipped" };
      });
      choiceKey = skip ? "skip" : "batch";
      response = skip ? "Skipped" : batchSelections.map((selection) => selection.choiceTitle).join("; ");
    } else if (said.length) {
      const option = request.options.find((candidate, index) => savedKey(candidate, index) === said[0]!.keys?.[0]);
      if (!option?.key) {
        toast.error("This question is no longer open. Open the thread to see where it stands.");
        return false;
      }
      choiceKey = option.key;
      const note = said[0]!.text?.trim();
      response = note ? `${option.title}

${note}` : option.title;
    } else {
      choiceKey = "skip";
      response = "Skipped";
    }
    const executionId = request.executionId ?? tab.run.executionId;
    if (request.messageId) {
      await postSpectra({
        action: "selectMessageChoice",
        messageId: request.messageId,
        ...(request.clarificationId ? { clarificationId: request.clarificationId } : {}),
        ...(executionId ? { executionId } : {}),
        choiceKey,
        choiceTitle: response,
        ...(batchSelections ? { batchSelections } : {}),
      });
    }
    const accepted = await engine.run(skip ? SKIP_QUESTION : response, "attachments" in answer ? answer.attachments ?? [] : [], {
      threadId: tab.threadId,
      clarificationId: request.clarificationId,
      choiceKey,
      choiceMessageId: request.messageId,
      executionId,
      ...(batchSelections ? { batchSelections } : {}),
    });
    if (accepted) await hide();
    return accepted;
  }

  // A clarification or a file.
  const text = answer.kind === "skip" ? SKIP_QUESTION : answer.kind === "text" || answer.kind === "answers" ? questionAnswerLabel(question, answer) : "";
  if (!text) return false;
  const accepted = await engine.run(text, "attachments" in answer ? answer.attachments ?? [] : [], { threadId: tab.threadId });
  if (accepted) await hide();
  return accepted;
}
