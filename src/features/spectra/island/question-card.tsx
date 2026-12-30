"use client";

import { toast } from "@/components/ui/toast";
import { forwardRef, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/utils";
import { InlineEmphasis } from "../components/inline-emphasis";
import { readCommandAttachment } from "../components/command-attachments";
import { approvalAnswer, approvalPart, INSTEAD_WORDS } from "../questions/approval";
import { QuestionForm } from "../questions/question-form";
import type { QuestionPart } from "../../../../shared/questions";
import { foldsFrom, useDrawnIn } from "./card-light";
import type { PendingQuestion, QuestionAnswer } from "./questions";

/*
 * A question or approval from Spectra (ISLAND.md, "Questions and
 * approvals"): the question in plain words with its choices as rows under it.
 * An approval is a question like any other: Allow, whatever else it brings,
 * Don't allow, and a last row to say what to do instead. Light from the island
 * draws it as it comes (card-light.ts).
 */

/** It comes up under whatever the pointer was doing: a press this soon was meant for the page. */
const PRESS_AFTER_MS = 450;

/** These answers are things in Spectra, and a message with files would lose which. */
const PICKS_THINGS = new Set<QuestionPart["kind"]>(["artifacts", "place", "point"]);

const footerLink =
  "rounded-control underline-offset-2 outline-none hover:text-[var(--text-primary)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)] disabled:opacity-45";

/** The card a moment longer, saying the answer landed, before it goes. */
export const AnsweredCard = forwardRef<HTMLDivElement, { question: string; label: string; /** How tall the question was. */ from?: number }>(function AnsweredCard({ question, label, from = 0 }, ref) {
  const card = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => foldsFrom(card.current, from), [from]);
  return (
    <div
      ref={(node) => {
        card.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      }}
      role="status"
      data-island-question-answered
      className="box-border w-[min(440px,calc(100vw-var(--spectra-rail-width,0px)-var(--spectra-lead-width,0px)-var(--spectra-side-width,0px)-var(--island-margins,32px)))] overflow-hidden spectra-question-paper rounded-surface border px-4 py-3 shadow-[var(--shadow-lg)]"
    >
      <p className="line-clamp-2 text-caption text-[var(--text-secondary)]">{question}</p>
      <p className="mt-1 flex items-center gap-1.5 text-ui font-medium text-[var(--text-primary)]">
        <Icon name="check" size={14} className="island-answered-check shrink-0 text-[var(--brand-primary)]" />
        <span className="min-w-0 truncate">{label}</span>
      </p>
    </div>
  );
});

export const QuestionCard = forwardRef<
  HTMLDivElement,
  {
    question: PendingQuestion;
    index: number;
    count: number;
    visible: boolean;
    onStep: (delta: number) => void;
    onAnswer: (answer: QuestionAnswer) => Promise<boolean>;
    onOpenThread?: () => void;
    /** Puts the question aside, still waiting: its thread's tab counts it until it is answered. */
    onLater: () => void;
  }
>(function QuestionCard({ question, index, count, visible, onStep, onAnswer, onOpenThread, onLater }, ref) {
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const approval = question.kind === "approval";

  useEffect(() => {
    setBusy(false);
  }, [question.key]);
  const card = useRef<HTMLDivElement | null>(null);
  useDrawnIn(card, visible);
  const shownAt = useRef(0);
  useEffect(() => {
    if (visible) shownAt.current = performance.now();
  }, [question.key, visible]);

  const send = async (answer: QuestionAnswer) => {
    if (busy) return;
    setBusy(true);
    try {
      if (!(await onAnswer(answer))) setBusy(false);
    } catch {
      setBusy(false);
    }
  };

  const words = (
    <p data-question-text className="min-w-0 flex-1 whitespace-pre-wrap text-ui font-medium leading-6 text-[var(--text-primary)]">
      <InlineEmphasis text={question.prompt} />
    </p>
  );

  return (
    <div
      ref={(node) => {
        card.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      }}
      role="dialog"
      aria-label={approval ? "Spectra asks for your OK" : "Spectra asks a question"}
      data-island-question
      data-wide={question.parts.some((part) => part.kind === "compare") || undefined}
      inert={!visible}
      aria-hidden={!visible}
      onClickCapture={(event) => {
        // From the keyboard (no detail) it was meant.
        const answers = (event.target as Element).closest(".spectra-answer-option, .spectra-answer-send");
        if (answers && event.detail && performance.now() - shownAt.current < PRESS_AFTER_MS) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      className={cn(
        "box-border w-[min(var(--question-width,440px),calc(100vw-var(--spectra-rail-width,0px)-var(--spectra-lead-width,0px)-var(--spectra-side-width,0px)-var(--island-margins,32px)))] spectra-question-paper rounded-surface border max-h-[calc(100dvh-196px)] overflow-y-auto px-4 pb-3 pt-3.5 shadow-[var(--shadow-lg)]",
        "transition-opacity duration-150",
        visible ? "opacity-100" : "pointer-events-none opacity-0",
      )}
    >
      <div className={cn("flex gap-2.5", count > 1 ? "items-center" : "items-start")}>
        {/* Several questions at once: each says which thread asks it, over the question. */}
        {count > 1 ? (
          <p data-question-thread className="min-w-0 flex-1 truncate text-micro leading-5 text-[var(--text-tertiary)]">
            {question.threadTitle}
          </p>
        ) : (
          words
        )}
        {count > 1 ? (
          <span className="flex shrink-0 items-center gap-0.5 text-micro text-[var(--text-tertiary)]">
            <IconButton icon="chevronRight" label="Previous question" size="compact" className="size-6 rotate-180" onClick={() => onStep(-1)} />
            {index + 1} of {count}
            <IconButton icon="chevronRight" label="Next question" size="compact" className="size-6" onClick={() => onStep(1)} />
          </span>
        ) : null}
        <IconButton icon="close" label="Answer later" size="compact" className="-mr-1.5 -mt-0.5 size-7 shrink-0" onClick={onLater} />
      </div>
      {count > 1 ? words : null}

      {question.file ? (
        <div className="spectra-answer-options mt-3">
          <input
            ref={fileRef}
            type="file"
            hidden
            accept={question.file.accept}
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              const attachment = await readCommandAttachment(file);
              if (attachment.error) return void toast.error(`${file.name}: ${attachment.error}`);
              void send({ kind: "text", text: `Here is ${file.name}.`, attachments: [attachment] });
            }}
          />
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="spectra-answer-option">
            <Icon name="attach" size={16} className="mt-0.5 shrink-0 text-[var(--text-secondary)]" />
            <span className="spectra-answer-label">Choose a file</span>
          </button>
        </div>
      ) : null}

      <QuestionForm
        className={question.file ? "mt-1" : "mt-3"}
        questionKey={question.key}
        parts={approval ? [approvalPart(question.prompt, question.alwaysAllow, question.said)] : question.parts}
        allowText={question.allowText}
        allowFiles={!approval && !question.parts.some((part) => PICKS_THINGS.has(part.kind))}
        busy={busy}
        placeholder={approval || question.permission ? INSTEAD_WORDS : undefined}
        onSubmit={({ answers, attachments }) => void send(approval ? approvalAnswer(answers[0]) : { kind: "answers", answers, attachments })}
      />

      <div className="mt-2.5 flex items-center gap-3 text-micro text-[var(--text-tertiary)]">
        {onOpenThread ? (
          <button type="button" onClick={onOpenThread} className={footerLink}>
            Open thread
          </button>
        ) : null}
        {!approval && !question.permission ? (
          <button type="button" disabled={busy} onClick={() => void send({ kind: "skip" })} className={cn(footerLink, "ml-auto")}>
            Skip, use your judgement
          </button>
        ) : null}
      </div>
    </div>
  );
});
