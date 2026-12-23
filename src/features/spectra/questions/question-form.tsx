"use client";

import { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { isAnswered, type PartAnswer, type QuestionPart } from "../../../../shared/questions";
import type { CommandAttachment } from "../components/command-attachments";
import { InlineEmphasis } from "../components/inline-emphasis";
import { AnswerBox } from "./answer-box";
import { QuestionControl } from "./question-parts";

/*
 * How a question from Spectra is answered, wherever it is asked: the island's
 * card, a thread, a chat in ChatGPT or Claude. One question has its control
 * and a box under it: with nothing picked the box is the answer, with
 * something picked it is a note to go with it. A short form has its questions
 * under each other and is sent once.
 */

export type QuestionReply = { answers: PartAnswer[]; attachments?: CommandAttachment[] };

/** What stands before anyone touches it: an amount and an order are already an answer. */
function starting(part: QuestionPart): PartAnswer {
  if (part.kind === "amount") return { id: part.id, amount: part.start ?? part.min ?? 0 };
  if (part.kind === "order") return { id: part.id, keys: (part.options ?? []).map((option) => option.key) };
  return { id: part.id };
}

type FormProps = {
  /** A new question starts empty. */
  questionKey: string;
  parts: readonly QuestionPart[];
  /** What was answered before, to change from. */
  said?: readonly PartAnswer[];
  /** Words of their own are an answer too. */
  allowText: boolean;
  allowFiles?: boolean;
  busy: boolean;
  placeholder?: string;
  onSubmit: (reply: QuestionReply) => void;
  className?: string;
};

export const QuestionForm = ({ questionKey, ...props }: FormProps) => <Form key={questionKey} {...props} />;

function Form({ parts, said: before, allowText, allowFiles = false, busy, placeholder, onSubmit, className }: Omit<FormProps, "questionKey">) {
  const [answers, setAnswers] = useState<Record<string, PartAnswer>>(() => Object.fromEntries(parts.map((part) => [part.id, before?.find((answer) => answer.id === part.id) ?? starting(part)])));
  const [files, setFiles] = useState<CommandAttachment[]>([]);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const one = parts.length === 1 ? parts[0]! : null;
  const of = (part: QuestionPart) => answers[part.id] ?? { id: part.id };
  const set = (part: QuestionPart, answer: Omit<PartAnswer, "id">) => setAnswers((current) => ({ ...current, [part.id]: { ...answer, id: part.id } }));

  const send = (given: readonly PartAnswer[]) => {
    if (busy) return;
    const said = parts.flatMap((part) => {
      const answer = given.find((entry) => entry.id === part.id);
      if (!answer || !isAnswered(part, answer)) return [];
      const text = answer.text?.trim();
      return [{ ...answer, text: text || undefined }];
    });
    if (said.length) onSubmit({ answers: said, ...(files.length ? { attachments: files } : {}) });
  };

  if (!one) {
    const every = parts.map(of);
    const some = parts.some((part) => isAnswered(part, of(part)));
    return (
      <div className={cn("spectra-answer", className)} data-question-answer="form">
        {parts.map((part) => (
          <fieldset key={part.id} className="spectra-answer-field-set">
            <legend>
              <InlineEmphasis text={part.prompt} />
            </legend>
            <QuestionControl part={part} answer={of(part)} busy={busy} inForm onChange={(answer) => set(part, answer)} />
          </fieldset>
        ))}
        <button type="button" className="spectra-answer-press self-start" data-main disabled={busy || !some} onClick={() => send(every)}>
          Send answers
        </button>
      </div>
    );
  }

  const answer = of(one);
  const picked = isAnswered(one, { ...answer, text: undefined });
  const words = answer.text ?? "";
  const ready = picked || (allowText && Boolean(words.trim()));
  // An answer nobody has to pick (an amount, an order) always takes a note.
  const showBox = one.kind === "text" || allowText || picked;
  const write = (text: string) => set(one, { ...answer, text });
  const confirm = one.kind === "confirm" ? one.options ?? [] : null;
  return (
    <div className={cn("spectra-answer", className)} data-question-answer={one.kind}>
      {confirm ? (
        <div className="spectra-answer-confirm">
          {confirm.map((option, index) => (
            <button key={option.key} type="button" className="spectra-answer-press" data-main={!index || undefined} disabled={busy} onClick={() => send([{ ...answer, keys: [option.key] }])}>
              {option.label}
            </button>
          ))}
        </div>
      ) : one.kind === "text" ? null : (
        <QuestionControl
          part={one}
          answer={answer}
          busy={busy}
          onChange={(next) => {
            set(one, { ...next, text: answer.text });
            if (one.kind === "choice" && next.keys?.length) window.requestAnimationFrame(() => fieldRef.current?.focus({ preventScroll: true }));
          }}
          onSend={(next) => send([{ ...next, id: one.id }])}
        />
      )}
      {showBox ? (
        <AnswerBox
          fieldRef={fieldRef}
          value={words}
          onChange={write}
          onSend={() => ready && send([answer])}
          ready={ready}
          busy={busy}
          label={picked ? "Note" : "Your answer"}
          placeholder={picked ? "Add a note (optional)" : placeholder ?? (one.kind === "text" ? "Write your answer" : "Or write your own answer")}
          {...(allowFiles ? { files, onFiles: setFiles } : {})}
        />
      ) : null}
    </div>
  );
}
