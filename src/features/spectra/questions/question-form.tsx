"use client";

import { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { asksPermission, isAnswered, type PartAnswer, type QuestionPart } from "../../../../shared/questions";
import type { CommandAttachment } from "../components/command-attachments";
import { InlineEmphasis } from "../components/inline-emphasis";
import { AnswerBox } from "./answer-box";
import { DecisionRows, OwnWordsRow } from "./decision-rows";
import { QuestionControl } from "./question-parts";

/*
 * How a question from Spectra is answered, wherever it is asked: the island's
 * card, a thread, a chat in ChatGPT or Claude. Whatever is asked, the choices
 * are rows under each other, and the last row is for words of their own: it
 * opens to write in when pressed. A yes or no is answered by its press; with
 * anything else picked, the box is a note to go with it. A short form has its
 * questions under each other and is sent once.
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

/** The last answer sent. A question that comes back because sending failed still holds it. */
let lastSent: { questionKey: string; answers: PartAnswer[]; files: CommandAttachment[] } | null = null;

export const QuestionForm = (props: FormProps) => <Form key={props.questionKey} {...props} />;

function Form({ questionKey, parts, said, allowText, allowFiles = false, busy, placeholder, onSubmit, className }: FormProps) {
  const [sent] = useState(() => (lastSent?.questionKey === questionKey ? lastSent : null));
  const before = sent?.answers ?? said;
  const [answers, setAnswers] = useState<Record<string, PartAnswer>>(() => Object.fromEntries(parts.map((part) => [part.id, before?.find((answer) => answer.id === part.id) ?? starting(part)])));
  const [files, setFiles] = useState<CommandAttachment[]>(sent?.files ?? []);
  const [writing, setWriting] = useState(false);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const one = parts.length === 1 ? parts[0]! : null;
  const of = (part: QuestionPart) => answers[part.id] ?? { id: part.id };
  const set = (part: QuestionPart, answer: Omit<PartAnswer, "id">) => setAnswers((current) => ({ ...current, [part.id]: { ...answer, id: part.id } }));

  const send = (given: readonly PartAnswer[]) => {
    if (busy) return;
    const reply = parts.flatMap((part) => {
      const answer = given.find((entry) => entry.id === part.id);
      if (!answer || !isAnswered(part, answer)) return [];
      const text = answer.text?.trim();
      return [{ ...answer, text: text || undefined }];
    });
    if (!reply.length) return;
    // A yes or no is pressed again; the words beside it are kept.
    lastSent = { questionKey, files, answers: parts.map((part) => (part.kind === "confirm" || asksPermission(part) ? { id: part.id, text: of(part).text } : (given.find((entry) => entry.id === part.id) ?? of(part)))) };
    onSubmit({ answers: reply, ...(files.length ? { attachments: files } : {}) });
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
  const atOnce = one.kind === "confirm" || asksPermission(one);
  // An answer nobody has to pick (an amount, an order) always takes a note.
  const showBox = one.kind === "text" || (allowText && (writing || Boolean(words))) || (picked && !atOnce);
  const ownWords = placeholder ?? "Or write your own answer";
  const write = (text: string) => set(one, { ...answer, text });
  return (
    <div className={cn("spectra-answer", className)} data-question-answer={one.kind}>
      {atOnce ? (
        <DecisionRows
          label={one.prompt}
          choices={one.options ?? []}
          picked={answer.keys?.[0]}
          busy={busy}
          onPick={(key) => {
            // The words belong to the last row: a press on another leaves them out.
            const pressed = { id: one.id, keys: [key] };
            set(one, { ...pressed, text: answer.text });
            send([pressed]);
          }}
        />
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
          onSend={() => ready && send([atOnce ? { id: one.id, text: words } : answer])}
          ready={ready}
          busy={busy}
          label={picked && !atOnce ? "Note" : "Your answer"}
          placeholder={picked && !atOnce ? "Add a note (optional)" : one.kind === "text" ? placeholder ?? "Write your answer" : ownWords}
          {...(allowFiles ? { files, onFiles: setFiles } : {})}
        />
      ) : allowText ? (
        <OwnWordsRow
          label={ownWords}
          busy={busy}
          onOpen={() => {
            setWriting(true);
            window.requestAnimationFrame(() => fieldRef.current?.focus({ preventScroll: true }));
          }}
        />
      ) : null}
    </div>
  );
}
