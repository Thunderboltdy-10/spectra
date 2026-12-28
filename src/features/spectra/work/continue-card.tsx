"use client";

import { Button } from "@/components/ui/button";
import { formatTimeOfDay } from "@/components/ui/when";
import type { WorkCard } from "../assistants/contract";

const DAY = 24 * 60 * 60 * 1_000;

/** "Due Friday 9 January, 14:30", the same in a tight place, and whether that is within a week. */
export function dueWords(dueDay: string, dueTime?: string, now = new Date()) {
  const due = new Date(`${dueDay}T00:00:00`);
  if (Number.isNaN(due.getTime())) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((due.getTime() - today.getTime()) / DAY);
  const time = dueTime ? formatTimeOfDay(dueTime) : "";
  const passed = days === 0 && dueTime !== undefined && now.getTime() > new Date(`${dueDay}T${dueTime}`).getTime();
  if (passed) return { words: `Was due today at ${time}`, short: "Overdue", days, soon: true };
  if (days < 0) return { words: `Was due ${due.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}`, short: "Overdue", days, soon: true };
  if (days < 2) {
    const day = days ? "Due tomorrow" : "Due today";
    return { words: time ? `${day} at ${time}` : day, short: time ? `${day}, ${time}` : day, days, soon: true };
  }
  return {
    short: `Due ${due.toLocaleDateString("en-GB", days < 7 ? { weekday: "long" } : { day: "numeric", month: "short" })}`,
    days,
    words: `Due ${due.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}${time ? `, ${time}` : ""}`,
    soon: days < 7 };
}

/**
 * Work to pick up again: what it is, where it stands and the one next step.
 * The same card in Spectra and inside an assistant. Seeing it starts nothing.
 */
export function ContinueCard({ card, onContinue, busy }: { card: WorkCard; onContinue: () => void; busy?: boolean }) {
  const due = card.dueDay ? dueWords(card.dueDay, card.dueTime) : null;
  return (
    <article className="continue-card" aria-label={card.title}>
      <div className="continue-card-head">
        <h2 className="continue-card-title">{card.title}</h2>
        {due && card.status === "active" ? (
          <span className="continue-card-due" data-soon={due.soon || undefined}>
            {due.words}
          </span>
        ) : null}
      </div>
      <p className="continue-card-message">{card.message}</p>
      <div className="continue-card-foot">
        <p className="continue-card-next">{card.next && card.status === "active" ? <mark>{card.next}</mark> : null}</p>
        {card.canOpen ? (
          <Button variant="primary" onClick={onContinue} disabled={busy} aria-label={`Continue ${card.title}`}>
            {card.status === "completed" ? "Open" : busy ? "Opening" : "Continue"}
          </Button>
        ) : null}
      </div>
    </article>
  );
}
