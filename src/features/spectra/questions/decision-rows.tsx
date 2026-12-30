import { cn } from "@/lib/utils";
import type { QuestionChoice } from "../../../../shared/questions";
import { InlineEmphasis } from "../components/inline-emphasis";
import { QuestionGlyph } from "./question-item";

/*
 * The look of every choice Spectra puts to someone: rows under each other,
 * never loose buttons. These are the ones a press answers at once (allow,
 * accept, send); rows picked before they are sent are in question-parts.tsx.
 */

export type Decision = Pick<QuestionChoice, "key" | "label" | "description" | "item">;

export function DecisionRows({
  label,
  choices,
  picked,
  busy,
  onPick,
  className,
}: {
  /** What is being decided, for a screen reader. */
  label: string;
  choices: readonly Decision[];
  /** The one on its way, while `busy`. */
  picked?: string | null;
  busy: boolean;
  onPick: (key: string) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("spectra-answer-options", className)}>
      {choices.map((choice) => (
        <button
          key={choice.key}
          type="button"
          data-decision={choice.key}
          disabled={busy}
          data-on={(busy && picked === choice.key) || undefined}
          onClick={() => onPick(choice.key)}
          className="spectra-answer-option"
        >
          <span aria-hidden className="spectra-answer-mark" />
          <QuestionGlyph option={choice} />
          <span className="min-w-0 flex-1">
            <span className="spectra-answer-label">
              <InlineEmphasis text={choice.label} />
            </span>
            {choice.description ? <span className="spectra-answer-description">{choice.description}</span> : null}
          </span>
        </button>
      ))}
    </div>
  );
}

/** The last row: words of their own, which open the box when pressed. */
export function OwnWordsRow({ label, busy, onOpen }: { label: string; busy: boolean; onOpen: () => void }) {
  return (
    <button type="button" data-own-words disabled={busy} onClick={onOpen} className="spectra-answer-option">
      <span aria-hidden className="spectra-answer-mark" />
      <span className="spectra-answer-label min-w-0 flex-1">{label}</span>
    </button>
  );
}
