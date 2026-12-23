"use client";

import { buttonVariants } from "@/components/ui/button";
import { useState, type CSSProperties } from "react";
import { Icon as Glyph } from "@/components/icons";
import { ChevronRight, Loader2, ShieldCheck } from "@/components/icons/glyph-icons";
import Link from "next/link";
import { presentById, type PresentedWorkType, workTypeMeta } from "../artifacts/presentation";
import { calendarTouchHref, isCalendarTouch } from "../calendar/domain/touch";
import type { HarnessAnswerValue } from "../ai/harness-exchange";
import { mergeTouch } from "../ai/harness-exchange";
import { InlineEmphasis } from "./inline-emphasis";
import { answersLine, partsOf, SKIP_QUESTION, type PartAnswer, type QuestionPart } from "../../../../shared/questions";
import { QuestionForm } from "../questions/question-form";
import type { HarnessArtifactTouchView, HarnessInputView } from "../ai/stream-events";

/*
 * The parts of a harness run the thread shows besides its text: the open
 * question or approval, the work it created, edited or referenced (one card
 * each). Widgets it drew render in thread-widget.tsx.
 */

type Answered = { key: string; question: string; label: string; parts?: QuestionPart[]; said?: PartAnswer[] };

/** What a changed answer sends: the question it is about, and the answer that now stands. */
export type ChangedAnswer = { text: string; references: Array<{ id: string; type: string; title: string }> };

const PLAIN_ANSWERS = new Set(["Allowed", "Not allowed", "Skipped"]);

/** What was asked and what was said, once it has been answered: one line, which opens again to change the answer. */
export function AnsweredInputs({ answers, onChange }: { answers: readonly Answered[]; /** Left out where a new answer would come too late. */ onChange?: (changed: ChangedAnswer) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!answers.length) return null;
  return (
    <ul className="spectra-answered" data-conversation-action="input-answered">
      {answers.map((answer) => {
        const parts = onChange && answer.parts?.length ? answer.parts : null;
        const changing = Boolean(parts) && open === answer.key;
        return (
          <li key={answer.key} aria-label="Answered">
            <p className="spectra-answered-line">
              {answer.question ? (
                <span className="spectra-answered-question" title={answer.question}>
                  <InlineEmphasis text={answer.question} />
                </span>
              ) : null}
              {answer.question ? <ChevronRight aria-hidden className="size-3 shrink-0 text-[var(--text-tertiary)]" /> : null}
              <span className="spectra-answered-answer" data-plain={PLAIN_ANSWERS.has(answer.label) || undefined} title={answer.label}>
                {answer.label}
              </span>
              {parts ? (
                <button type="button" aria-expanded={changing} onClick={() => setOpen(changing ? null : answer.key)}>
                  {changing ? "Keep it" : "Change"}
                </button>
              ) : null}
            </p>
            {parts && changing ? (
              <QuestionForm
                className="mt-2"
                questionKey={answer.key}
                parts={parts}
                said={answer.said}
                allowText
                busy={false}
                onSubmit={({ answers: said }) => {
                  setOpen(null);
                  onChange!(changedAnswer(answer.question, parts, said));
                }}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function changedAnswer(question: string, parts: readonly QuestionPart[], answers: readonly PartAnswer[]): ChangedAnswer {
  return {
    text: `Changed my answer to "${question}": ${answersLine(parts, answers)}`,
    references: answers.flatMap((answer) => (answer.items ?? []).map(({ id, type, title }) => ({ id, type, title }))),
  };
}

export function HarnessInputPanel({
  input,
  onAnswer,
}: {
  input: HarnessInputView;
  onAnswer: (value: HarnessAnswerValue) => Promise<boolean> | boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const send = async (key: string, value: HarnessAnswerValue) => {
    if (busy) return;
    setBusy(key);
    try {
      await onAnswer(value);
    } finally {
      setBusy(null);
    }
  };
  const approval = input.kind === "approval";
  const showText = !approval && (input.allowText || !input.options?.length);
  return (
    <section
      data-spectra-card="result"
      data-card-state="confirmation"
      aria-label={approval ? "Spectra asks for your OK" : "Spectra asks a question"}
      className="mt-4 px-3.5 py-3"
    >
      <div className="flex items-start gap-2.5">
        {approval ? <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]" /> : null}
        <p className="min-w-0 flex-1 whitespace-pre-wrap text-caption leading-5 text-[var(--text-primary)]">
          <InlineEmphasis text={input.question} />
        </p>
      </div>
      {approval ? (
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <>
            <AnswerButton
              primary
              busy={busy === "allow"}
              disabled={Boolean(busy)}
              title="Spectra will not ask again for this kind of change in this thread"
              onClick={() => void send("allow", { kind: "approval", allowed: true })}
            >
              Allow
            </AnswerButton>
            {input.alwaysAllowLabel ? (
              <AnswerButton
                busy={busy === "always"}
                disabled={Boolean(busy)}
                onClick={() => void send("always", { kind: "approval", allowed: true, alwaysAllow: true })}
              >
                {input.alwaysAllowLabel}
              </AnswerButton>
            ) : null}
            <AnswerButton busy={busy === "deny"} disabled={Boolean(busy)} onClick={() => void send("deny", { kind: "approval", allowed: false })}>
              Don&apos;t allow
            </AnswerButton>
          </>
      </div>
      ) : (
        <>
          <QuestionForm
            className="mt-2.5"
            questionKey={input.toolCallId}
            parts={partsOf(input)}
            allowText={showText}
            busy={Boolean(busy)}
            onSubmit={({ answers }) => void send("answer", { kind: "question", parts: answers })}
          />
          <button type="button" disabled={Boolean(busy)} className="spectra-answer-skip" onClick={() => void send("skip", { kind: "question", text: SKIP_QUESTION })}>
            Skip, use your judgement
          </button>
        </>
      )}
    </section>
  );
}

function AnswerButton({
  children,
  primary = false,
  busy = false,
  disabled,
  title,
  onClick,
}: {
  children: React.ReactNode;
  primary?: boolean;
  busy?: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={buttonVariants({ variant: primary ? "primary" : "ghost" })}
    >
      {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
      {children}
    </button>
  );
}

/** Touches from any source, one per piece of work. */
export function dedupeTouches(touches: readonly HarnessArtifactTouchView[]) {
  return touches.reduce<HarnessArtifactTouchView[]>((list, touch) => mergeTouch(list, touch), []);
}

/** Reads the work a saved assistant message records, ignoring anything malformed. */
export function messageTouches(metadata: Record<string, unknown> | undefined): HarnessArtifactTouchView[] {
  const rows = metadata?.artifacts;
  if (!Array.isArray(rows)) return [];
  return dedupeTouches(
    rows.flatMap((row) => {
      if (!row || typeof row !== "object") return [];
      const value = row as Record<string, unknown>;
      const action = value.action === "created" || value.action === "edited" || value.action === "referenced" ? value.action : null;
      if (typeof value.id !== "string" || typeof value.title !== "string" || !action) return [];
      return [
        {
          id: value.id,
          type: typeof value.type === "string" ? value.type : "document",
          title: value.title,
          action,
          ...(typeof value.change === "string" && value.change.trim() ? { change: value.change } : {}),
          ...(action === "edited" && typeof value.region === "string" && value.region ? { region: value.region } : {}),
        },
      ];
    }),
  );
}

const ACTION_COPY = { created: "Created", edited: "Edited", referenced: "Used" } as const;

/*
 * The work a response made or changed, as slips in each work's colour
 * (LANGUAGE.md, "Cards"): what happened to it, its name, and what changed.
 * The whole slip opens the work beside the thread.
 */
export function WorkTouchCards({
  touches,
  onOpen,
  currentTitles,
  undone = false,
}: {
  touches: readonly HarnessArtifactTouchView[];
  /** Opens the work; an edit lands on the region it changed. */
  onOpen?: (artifactId: string, regionId?: string) => void;
  /** Names as they are now, when known: a work renamed since keeps its new name here. */
  currentTitles?: ReadonlyMap<string, string>;
  /** The run was undone: a slip says what became of the work, not what the run did. */
  undone?: boolean;
}) {
  const unique = dedupeTouches(touches).map((touch) => {
    const title = currentTitles?.get(touch.id);
    return title && title !== touch.title ? { ...touch, title } : touch;
  });
  if (unique.length === 0) return null;
  return (
    <ul className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-2" aria-label="Artifacts from this response">
      {unique.map((touch) => {
        const calendar = isCalendarTouch(touch.id);
        const meta = calendar
          ? { ...workTypeMeta.planner_task, glyph: "calendar" as const, label: "Calendar event" }
          : presentById(touch.id, touch.type as PresentedWorkType, touch.title);
        const reversed = undone && touch.action !== "referenced";
        const action = reversed ? "Undone" : ACTION_COPY[touch.action];
        // A change that only repeats the action ("Edited", "Edited") says it once.
        const change = reversed
          ? touch.action === "created" ? "Moved to the Trash" : "Put back as it was"
          : touch.change?.trim() && touch.change.trim().toLowerCase() !== action.toLowerCase() ? touch.change : meta.label;
        // What the undo sent to the Trash doesn't open from here.
        const opens = reversed && touch.action === "created" ? undefined : onOpen;
        const body = (
          <>
            <span className="work-slip-glyph" aria-hidden>
              <Glyph name={meta.glyph} size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="work-slip-title">{touch.title}</span>
              <span className="work-slip-line">
                <span className="work-slip-action">{action}</span>
                <span className="truncate">{change}</span>
              </span>
            </span>
            {opens ? <span className="work-slip-open">Open</span> : null}
          </>
        );
        return (
          <li key={touch.id} data-work-slip style={{ "--work-hue": meta.color, "--work-tint": meta.soft } as CSSProperties}>
            {calendar && !reversed ? (
              // An event is not a work: it opens the calendar on its day.
              <Link href={calendarTouchHref(touch.region)} aria-label={`Show ${touch.title} in your calendar`} className="work-slip">
                {body}
              </Link>
            ) : opens && !calendar ? (
              <button type="button" onClick={() => opens(touch.id, touch.region)} aria-label={`Open ${touch.title}`} className="work-slip">
                {body}
              </button>
            ) : (
              <div className="work-slip">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
