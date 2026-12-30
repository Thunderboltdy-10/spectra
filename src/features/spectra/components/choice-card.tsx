import type { ReactNode } from "react";

/**
 * One of a few big answers, side by side: its name, a picture, and what it
 * means in short lines. Where artifacts are kept and what an AI may do both
 * use it. The styles are `.work-home-*` in spectra-devices.css.
 */
export function ChoiceCard({
  label,
  note,
  recommended = false,
  picture,
  impacts,
  selected,
  unavailable = null,
  onChoose,
}: {
  label: string;
  note: string;
  recommended?: boolean;
  picture: ReactNode;
  impacts: ReadonlyArray<{ good: boolean; text: string }>;
  selected: boolean;
  unavailable?: string | null;
  onChoose: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={Boolean(unavailable)}
      title={unavailable ?? undefined}
      onClick={onChoose}
      className="work-home-card"
    >
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-ui font-medium text-[var(--text-primary)]">{label}</span>
          <span className="work-home-note" data-recommended={recommended || undefined}>
            {recommended ? `Recommended. ${note}` : note}
          </span>
        </span>
        {picture}
      </span>
      <span className="mt-2 block space-y-1">
        {impacts.map((impact) => (
          <span key={impact.text} className="work-home-impact" data-good={impact.good}>
            <span aria-hidden className="work-home-impact-mark" />
            {impact.text}
          </span>
        ))}
      </span>
    </button>
  );
}
