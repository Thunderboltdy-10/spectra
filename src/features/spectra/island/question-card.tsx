"use client";

import { buttonVariants } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { forwardRef, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import { SplitButton } from "@/components/ui/split-button";
import { cn } from "@/lib/utils";
import { InlineEmphasis } from "../components/inline-emphasis";
import { readCommandAttachment } from "../components/command-attachments";
import { QuestionForm } from "../questions/question-form";
import type { QuestionPart } from "../../../../shared/questions";
import type { PendingQuestion, QuestionAnswer } from "./questions";

/*
 * A question or approval from Spectra (ISLAND.md, "Questions and
 * approvals"): the question in plain words with its answer form under it, and
 * for approvals Allow (with "Always allow" in its menu) and Don't allow.
 * Typing answers a question, or declines an approval with what to do instead.
 */

const chip = buttonVariants({ variant: "secondary" });

/** What an approval takes besides its buttons: what to do instead. */
const INSTEAD: QuestionPart[] = [{ id: "q1", kind: "text", prompt: "What to do instead" }];

/** These answers are things in Spectra, and a message with files would lose which. */
const PICKS_THINGS = new Set<QuestionPart["kind"]>(["artifacts", "place", "point"]);

const footerLink =
  "rounded-control underline-offset-2 outline-none hover:text-[var(--text-primary)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)] disabled:opacity-45";

/** The card a moment longer, saying the answer landed, before it goes. */
export function AnsweredCard({ question, label }: { question: string; label: string }) {
  return (
    <div
      role="status"
      data-island-question-answered
      className="box-border w-[min(440px,calc(100vw-var(--spectra-rail-width,0px)-var(--spectra-lead-width,0px)-var(--spectra-side-width,0px)-32px))] spectra-question-paper rounded-surface border px-4 py-3 shadow-[var(--shadow-lg)]"
    >
      <p className="line-clamp-2 text-caption text-[var(--text-secondary)]">{question}</p>
      <p className="mt-1 flex items-center gap-1.5 text-ui font-medium text-[var(--text-primary)]">
        <Icon name="check" size={14} className="shrink-0 text-[var(--accent-cyan)]" />
        <span className="min-w-0 truncate">{label}</span>
      </p>
    </div>
  );
}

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
    /** The reader is with the question (pointer, keys): it is not put aside for being idle. */
    onActivity: () => void;
  }
>(function QuestionCard({ question, index, count, visible, onStep, onAnswer, onOpenThread, onLater, onActivity }, ref) {
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const approval = question.kind === "approval";

  useEffect(() => {
    setBusy(null);
  }, [question.key]);

  const send = async (key: string, answer: QuestionAnswer) => {
    if (busy) return;
    setBusy(key);
    try {
      const accepted = await onAnswer(answer);
      if (!accepted) setBusy(null);
    } catch {
      setBusy(null);
    }
  };

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={approval ? "Spectra asks for your OK" : "Spectra asks a question"}
      data-island-question
      data-wide={question.parts.some((part) => part.kind === "compare") || undefined}
      inert={!visible}
      aria-hidden={!visible}
      onPointerMove={onActivity}
      onKeyDown={onActivity}
      onFocus={onActivity}
      className={cn(
        "box-border w-[min(var(--question-width,440px),calc(100vw-var(--spectra-rail-width,0px)-var(--spectra-lead-width,0px)-var(--spectra-side-width,0px)-32px))] spectra-question-paper rounded-surface border max-h-[calc(100dvh-160px)] overflow-y-auto px-4 pb-3 pt-3.5 shadow-[var(--shadow-lg)]",
        "transition-opacity duration-150",
        visible ? "opacity-100" : "pointer-events-none opacity-0",
      )}
    >
      <div className="flex items-start gap-2.5">
        <div className="min-w-0 flex-1">
          {/* Several questions at once: each says which thread asks it. */}
          {count > 1 && question.threadTitle ? (
            <p data-question-thread className="truncate text-micro leading-5 text-[var(--text-tertiary)]">
              {question.threadTitle}
            </p>
          ) : null}
          <p data-question-text className="whitespace-pre-wrap text-ui font-medium leading-6 text-[var(--text-primary)]">
            <InlineEmphasis text={question.prompt} />
          </p>
        </div>
        {count > 1 ? (
          <span className="flex shrink-0 items-center gap-0.5 text-micro text-[var(--text-tertiary)]">
            <IconButton icon="chevronRight" label="Previous question" size="compact" className="size-6 rotate-180" onClick={() => onStep(-1)} />
            {index + 1} of {count}
            <IconButton icon="chevronRight" label="Next question" size="compact" className="size-6" onClick={() => onStep(1)} />
          </span>
        ) : null}
        <IconButton icon="close" label="Answer later" size="compact" className="-mr-1.5 -mt-0.5 size-7 shrink-0" onClick={onLater} />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5 empty:hidden">
        {approval ? (
          <>
            {question.alwaysAllow ? (
              <SplitButton
                label={busy === "allow" ? "Allowing…" : "Allow"}
                onClick={() => void send("allow", { kind: "allow" })}
                items={[{ key: "always", label: question.alwaysAllow.label, description: question.alwaysAllow.description }]}
                onSelect={() => void send("allow", { kind: "allow", always: true })}
                menuLabel="More ways to allow"
                layer="toast"
                disabled={Boolean(busy)}
              />
            ) : (
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void send("allow", { kind: "allow" })}
                className={buttonVariants({ variant: "primary" })}
              >
                {busy === "allow" ? "Allowing…" : "Allow"}
              </button>
            )}
            <button type="button" disabled={Boolean(busy)} onClick={() => void send("deny", { kind: "deny" })} className={chip}>
              Don&apos;t allow
            </button>
          </>
        ) : null}
        {question.file ? (
          <>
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
                void send("file", { kind: "text", text: `Here is ${file.name}.`, attachments: [attachment] });
              }}
            />
            <button type="button" disabled={Boolean(busy)} onClick={() => fileRef.current?.click()} className={chip}>
              <Icon name="attach" size={14} className="mr-1.5" />
              Choose a file
            </button>
          </>
        ) : null}
      </div>

      {approval && !question.allowText ? null : (
        <QuestionForm
          className="mt-3"
          questionKey={question.key}
          parts={approval ? INSTEAD : question.parts}
          allowText={question.allowText}
          allowFiles={!approval && !question.parts.some((part) => PICKS_THINGS.has(part.kind))}
          busy={Boolean(busy)}
          placeholder={approval ? "Or say what to do instead" : undefined}
          onSubmit={({ answers, attachments }) =>
            void send("answer", approval ? { kind: "deny", text: answers[0]?.text } : { kind: "answers", answers, attachments })
          }
        />
      )}

      <div className="mt-2.5 flex items-center gap-3 text-micro text-[var(--text-tertiary)]">
        {onOpenThread ? (
          <button type="button" onClick={onOpenThread} className={footerLink}>
            Open thread
          </button>
        ) : null}
        {!approval ? (
          <button type="button" disabled={Boolean(busy)} onClick={() => void send("skip", { kind: "skip" })} className={cn(footerLink, "ml-auto")}>
            Skip, use your judgement
          </button>
        ) : null}
      </div>
    </div>
  );
});
