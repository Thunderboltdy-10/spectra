import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";

/** One thing an artifact's About says: a mark, the words, and what can be done about it at the end of the line. */
export function AboutRow({ glyph, label, action, children, below }: { glyph: IconName; /** What this line is about, for a screen reader: the mark says it to the eye. */ label: string; action?: ReactNode; children: ReactNode; /** Opens under the line, the full width of it. */ below?: ReactNode }) {
  return (
    <div className="about-row" role="group" aria-label={label}>
      <Icon name={glyph} size={16} />
      <div className="about-row-words">{children}</div>
      {action}
      {below ? <div className="about-row-below">{below}</div> : null}
    </div>
  );
}

/** What can be done, as a word at the end of a line or a heading. */
export function AboutAction({ children, onPress, expanded, label }: { children: ReactNode; onPress: (from: HTMLButtonElement) => void; expanded?: boolean; label?: string }) {
  return (
    <button type="button" className="about-action" aria-label={label} aria-expanded={expanded} onClick={(event) => onPress(event.currentTarget)}>
      {children}
    </button>
  );
}

/** A part of About with a name, and one thing to do in it. */
export function AboutSection({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="about-section" data-about={id} aria-labelledby={`about-${id}`}>
      <header>
        <h3 id={`about-${id}`}>{title}</h3>
        {action}
      </header>
      {children}
    </section>
  );
}
