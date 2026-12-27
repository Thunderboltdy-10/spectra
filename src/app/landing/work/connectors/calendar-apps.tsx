"use client";

import { useRef, useState, type CSSProperties, type PointerEvent as Pointer, type ReactNode } from "react";
import { dayAt } from "../../world/story";
import { F, G, type FluentGlyph, type GoogleGlyph } from "./glyphs";
import { AppIcon } from "./icons";
import type { Event, Provider } from "./outside";

/*
 * Google Calendar and Outlook's calendar on the web, a week of each. What is
 * in them can be dragged to another day or hour, and a press on an empty hour
 * puts something new there.
 */

export type Draft = { startAt: number; title: string } | null;
export type CalendarApp = { events: Event[]; draft: Draft; onMove: (id: string, startAt: number) => void; onDraft: (draft: Draft) => void; onSave: () => void };

const DAYS = [0, 1, 2, 3, 4, 5, 6];
const QUARTER = 15 * 60_000;
const HOUR = 3_600_000;
const date = (day: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", options).format(dayAt(day, 12));
const clock = (at: number, short: boolean) => {
  const [hour, minute] = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false }).format(at).split(":").map(Number) as [number, number];
  const half = hour < 12 ? "am" : "pm";
  return `${hour % 12 || 12}${short && !minute ? "" : `:${String(minute).padStart(2, "0")}`}${half}`;
};
const span = ({ startAt, endAt }: { startAt: number; endAt: number }) => `${clock(startAt, true).replace(/[ap]m$/, "")} – ${clock(endAt, true)}`;
const dayOf = (at: number) => DAYS.findLast((day) => at >= dayAt(day, 0)) ?? 0;
const month = () => {
  const [from, to] = [date(0, { month: "short", year: "numeric" }), date(6, { month: "short", year: "numeric" })];
  return from === to ? date(0, { month: "long", year: "numeric" }) : from.slice(-4) === to.slice(-4) ? `${from.slice(0, -5)} – ${to}` : `${from} – ${to}`;
};

/** The hours, with what is in them. `tall` is an hour's height, `side` the room the hours' names take. */
function Hours({ of, first, tall, side, events, draft, onMove, onDraft, onSave }: CalendarApp & { of: Provider; first: number; tall: number; side: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const held = useRef<{ id: string; grab: number; moved: boolean } | null>(null);
  const [holding, setHolding] = useState<string | null>(null);
  /** The time a point in the hours stands for. */
  const timeAt = (event: Pointer, grab = 0) => {
    const box = ref.current!.getBoundingClientRect();
    const scale = box.width / ref.current!.offsetWidth;
    const day = Math.max(0, Math.min(6, Math.floor(((event.clientX - box.left) / box.width) * 7)));
    const hours = first + (event.clientY - box.top) / scale / tall;
    return dayAt(day, 0) + Math.round((Math.max(first, Math.min(22, hours)) * HOUR - grab) / QUARTER) * QUARTER;
  };
  const place = ({ startAt, endAt }: { startAt: number; endAt: number }): CSSProperties => {
    const day = dayOf(startAt);
    return { left: `${(day * 100) / 7}%`, top: ((startAt - dayAt(day, 0)) / HOUR - first) * tall, height: ((endAt - startAt) / HOUR) * tall };
  };
  return (
    <div className="cn-hours" style={{ "--tall": `${tall}px`, "--side": `${side}px` } as CSSProperties}>
      <div className="cn-hours-names" aria-hidden>
        {Array.from({ length: 12 }, (_, index) => <span key={index}>{((first + index) % 12) || 12} {first + index < 12 ? "AM" : "PM"}</span>)}
      </div>
      <div
        ref={ref}
        className="cn-hours-room"
        onPointerDown={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          if (draft) return onSave();
          onDraft({ startAt: timeAt(event, HOUR / 2), title: "" });
        }}
        onPointerMove={(event) => {
          const now = held.current;
          if (!now) return;
          now.moved = true;
          onMove(now.id, timeAt(event, now.grab));
        }}
        onPointerUp={() => {
          held.current = null;
          setHolding(null);
        }}
      >
        {DAYS.map((day) => <i key={day} style={{ left: `${(day * 100) / 7}%` }} aria-hidden />)}
        {events.map((each) => (
          <div
            key={each.id}
            className="cn-event"
            data-event={each.id}
            data-held={holding === each.id || undefined}
            style={place(each)}
            onPointerDown={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              held.current = { id: each.id, grab: ((event.clientY - box.top) / box.height) * (each.endAt - each.startAt), moved: false };
              setHolding(each.id);
              ref.current?.setPointerCapture(event.pointerId);
            }}
          >
            <b>{each.title}</b>
            <span>{span(each)}</span>
          </div>
        ))}
        {draft ? (
          <>
            <div className="cn-event" data-draft="" style={place({ startAt: draft.startAt, endAt: draft.startAt + HOUR })}>
              <b>{draft.title || (of === "google" ? "(No title)" : "New event")}</b>
              <span>{span({ startAt: draft.startAt, endAt: draft.startAt + HOUR })}</span>
            </div>
            <Quick of={of} draft={draft} onDraft={onDraft} onSave={onSave} style={place({ startAt: draft.startAt, endAt: draft.startAt + HOUR })} />
          </>
        ) : null}
      </div>
    </div>
  );
}

/** The small card either opens beside a new event. */
function Quick({ of, draft, style, onDraft, onSave }: { of: Provider; draft: NonNullable<Draft>; style: CSSProperties; onDraft: (draft: Draft) => void; onSave: () => void }) {
  const day = dayOf(draft.startAt);
  const at: CSSProperties = { top: Math.max(4, Number(style.top) - 70), ...(day > 2 ? { right: `calc(${((7 - day) * 100) / 7}% + 10px)` } : { left: `calc(${((day + 1) * 100) / 7}% + 10px)` }) };
  const when = `${date(day, { weekday: "long", day: "numeric", month: "long" })}`;
  const field = <input data-draft-title="" autoFocus={false} aria-label="Title" placeholder="Add title" value={draft.title} onChange={(event) => onDraft({ ...draft, title: event.target.value })} onKeyDown={(event) => event.key === "Enter" && onSave()} />;
  return of === "google" ? (
    <div className="cn-quick" data-of="google" style={at}>
      <p aria-hidden><G of="close" /></p>
      {field}
      <nav aria-hidden><b>Event</b><span>Task</span><span>Appointment schedule</span></nav>
      <div aria-hidden><G of="snooze" /><span>{when}<br /><small>{span({ startAt: draft.startAt, endAt: draft.startAt + HOUR })}</small></span></div>
      <footer><span aria-hidden>More options</span><button type="button" onClick={onSave}>Save</button></footer>
    </div>
  ) : (
    <div className="cn-quick" data-of="microsoft" style={at}>
      <div data-row=""><AppIcon of="outlook" size={20} /><span aria-hidden>Calendar</span></div>
      {field}
      <div aria-hidden><F of="cal" /><span>{when}<br /><small>{span({ startAt: draft.startAt, endAt: draft.startAt + HOUR })}</small></span></div>
      <footer><button type="button" onClick={onSave}>Save</button><span aria-hidden>More options</span></footer>
    </div>
  );
}

const Gs = ({ of }: { of: GoogleGlyph[] }) => of.map((name) => <span key={name} className="cn-round"><G of={name} /></span>);
const Dates = ({ children }: { children: (day: number) => ReactNode }) => <div className="cn-dates" aria-hidden>{DAYS.map((day) => <span key={day} data-today={day === 0 || undefined}>{children(day)}</span>)}</div>;

export function GoogleCalendar(props: CalendarApp) {
  return (
    <div className="cn-gc">
      <header aria-hidden>
        <Gs of={["menu"]} /><AppIcon of="googleCalendar" size={36} /><b>Calendar</b>
        <span className="cn-gc-pill">Today</span><Gs of={["chevLeft", "chevRight"]} /><strong>{month()}</strong>
        <Gs of={["search"]} /><span className="cn-gc-pill">7 days<G of="down" size={18} /></span><span className="cn-you">Y</span>
      </header>
      <main>
        <Dates>{(day) => <><small>{date(day, { weekday: "short" })}</small><b>{date(day, { day: "numeric" })}</b></>}</Dates>
        <Hours {...props} of="google" first={13} tall={48} side={56} />
      </main>
    </div>
  );
}

const Fs = ({ of }: { of: FluentGlyph[] }) => of.map((name) => <F key={name} of={name} />);

export function OutlookCalendar(props: CalendarApp) {
  return (
    <div className="cn-oc">
      <header aria-hidden><F of="launcher" /><b>Outlook</b><span><F of="search" size={16} />Search</span><Fs of={["settings"]} /><span className="cn-you">Y</span></header>
      <nav aria-hidden><F of="mail" /><span data-on=""><F of="calOn" /></span><Fs of={["people", "todo"]} /></nav>
      <main>
        <p aria-hidden><span className="cn-oc-new"><F of="calOn" size={16} />New event<F of="down" size={12} /></span><span><F of="day" />Day</span><span><F of="week" />Work week</span><span data-on=""><F of="cal" />Week</span><span><F of="month" />Month</span></p>
        <section>
          <h4 aria-hidden><span><F of="today" size={18} />Today</span><Fs of={["left", "right"]} /><b>{date(0, { day: "numeric", month: "long" })} – {date(6, { day: "numeric", month: "long", year: "numeric" })}</b></h4>
          <Dates>{(day) => <><b>{date(day, { day: "numeric" })}</b><small>{date(day, { weekday: "short" })}</small></>}</Dates>
          <Hours {...props} of="microsoft" first={13} tall={48} side={50} />
        </section>
      </main>
    </div>
  );
}
