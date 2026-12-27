"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { LibraryNote } from "@/features/spectra/organization/library-note";
import type { MailSummary } from "@/features/spectra/mail/mail-types";
import { MailRows } from "@/features/spectra/mail/ui/mail-list";
import { dayAt } from "../../world/story";
import { DAYS, type Card, type Happening, type Todo } from "./own";

/*
 * The things themselves, as they stand in Spectra: a card in the Library,
 * what is on the calendar, a task, an email. Nothing of the pages round them.
 */

const NONE: ReadonlySet<string> = new Set();
const noop = () => undefined;

export const WorkCard = ({ card, where }: { card: Card; where?: string }) => (
  <div className="cn-card" data-thing={card.id}>
    <LibraryNote node={card.node} place={null} where={where} now={dayAt(0, 20)} onOpen={noop} onMenu={noop} />
  </div>
);
export const Cards = ({ cards, where }: { cards: Card[]; where?: string }) => <div className="cn-cards">{cards.map((each) => <WorkCard key={each.id} card={each} where={where} />)}</div>;

const FIRST = 15;
const HOUR = 46;
const clock = (hour: number) => new Date(dayAt(1, Math.floor(hour), (hour % 1) * 60)).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** Four days of the week after school, with what the account has on them. */
export function Days({ items, icon, ink }: { items: Happening[]; icon: IconName; ink: string }) {
  return (
    <div className="cn-days cal-sheet" style={{ "--hour": `${HOUR}px` } as CSSProperties}>
      {DAYS.map((day, on) => {
        const date = new Date(dayAt(day, 12));
        return (
          <div key={day} className="cn-day">
            <p><span>{date.toLocaleDateString("en-US", { weekday: "short" })}</span>{date.getDate()}</p>
            <div>
              {items.filter((each) => each.on === on).map(({ id, title, from, hours }) => (
                <button
                  key={id}
                  type="button"
                  className="spectra-calendar-block group absolute overflow-hidden text-left"
                  data-thing={id}
                  data-outside=""
                  style={{ top: (from - FIRST) * HOUR, height: hours * HOUR - 3, left: 3, right: 3, "--block-ink": ink } as CSSProperties}
                >
                  <span className="spectra-calendar-block-time">{clock(from)}</span>
                  <span className="spectra-calendar-block-title">{title}</span>
                  <Icon name={icon} size={11} className="cal-block-source" />
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Its list of things to do. A tick is the visitor's to give. */
export function Todos({ items, list, icon, ink, onTick }: { items: Todo[]; list: string; icon: IconName; ink: string; onTick: (id: string) => void }) {
  return (
    <ul className="tasks-rows cn-todos">
      {items.map(({ id, title, due, done }) => (
        <li key={id} className="tasks-row" data-thing={id} data-done={done || undefined} style={{ "--task-ink": ink } as CSSProperties}>
          <div className="tasks-row-inner">
            <div className="tasks-row-line">
              <button type="button" role="checkbox" aria-checked={Boolean(done)} aria-label={`Mark “${title}” as ${done ? "not done" : "done"}`} className="tasks-check" onClick={() => onTick(id)}>
                <Icon name="check" size={13} />
              </button>
              <button type="button" className="tasks-row-main" onClick={() => onTick(id)}>
                <span className="tasks-row-title">{title}</span>
                <span className="tasks-row-place"><i aria-hidden />{list}</span>
              </button>
              {due && !done ? <span className="tasks-due">{due}</span> : null}
              <span className="tasks-row-mark"><Icon name={icon} size={14} /></span>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Emails as the list in Mail has them. */
export function Emails({ items, outgoing = false }: { items: MailSummary[]; outgoing?: boolean }) {
  const [now] = useState(() => Date.now());
  const [open, setOpen] = useState<string | null>(null);
  const read = items.map((each) => (each.id === open ? { ...each, unread: false } : each));
  return (
    <div className="cn-emails">
      <MailRows items={read} now={now} boxOf={noop} showAccount={false} outgoing={outgoing} openId={open} selected={NONE} leaving={NONE} needs={NONE} canArchive={false} onOpen={(item) => setOpen(item.id)} onSelect={(item) => setOpen(item.id)} onQuick={noop} />
    </div>
  );
}

/** Something new comes up where it belongs. */
export function rise(node?: Element | null) {
  node?.animate(
    [
      { opacity: 0, scale: 0.6, translate: "0 12px" },
      { opacity: 1, scale: 1.05, translate: "0 0", offset: 0.6 },
      { opacity: 1, scale: 1, translate: "0 0" },
    ],
    { duration: 520, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
  );
}
export const thing = (section: string, id: string) => document.querySelector(`[data-of="${section}"] [data-thing="${id}"]`);
export const Scene = ({ id, tone, words, children }: { id: string; tone: Record<string, unknown>; words: ReactNode; children: ReactNode }) => (
  <section id={id} className="hw-scene cn-scene" data-lay="middle" {...tone} aria-labelledby={`cn-${id}`}>
    <div className="hw-copy">{words}</div>
    {children}
  </section>
);
