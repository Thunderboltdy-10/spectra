import { ArrowUp, Check, ChevronLeft, ChevronRight, MessagesSquare, Paperclip, Plus } from "@/components/icons/glyph-icons";
import type { CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { LivePrism } from "../spectra/prism/live-prism";
import { WEEK } from "./film/script";
import type { Subject } from "./film/subjects";

/*
 * Spectra's own windows in the story: the app's markup and classes with
 * nothing behind them, so they change when it does. The programs outside it
 * are copies of the real ones, in outside/.
 */

/* ---- Spectra's editor --------------------------------------------------- */

/** The line at the foot of a document. */
export function StudioFoot({ words }: { words: number }) {
  return (
    <div className="wk-studio-foot document-rail">
      <p className="document-rail-counts"><span>{words} words</span></p>
      <div className="document-rail-view">
        <div className="document-rail-views">
          <button type="button" tabIndex={-1}>Flowing</button>
          <button type="button" tabIndex={-1} aria-checked="true" role="radio">Pages</button>
        </div>
      </div>
    </div>
  );
}

/** The app's island: its threads over the field that asks. */
export function IslandField({ thread }: { thread: string }) {
  return (
    <div className="wk-island" data-k="island">
      <div className="wk-island-tabs">
        <span><Plus className="size-4" /></span>
        <span data-named="">{thread}</span>
        <span><MessagesSquare className="size-4" /></span>
      </div>
      <div className="wk-island-field">
        <LivePrism width="46px" />
        <span data-k="island-text" />
        <Paperclip className="size-5" />
        <Icon name="mic" size={20} />
        <b><ArrowUp className="size-5" /></b>
      </div>
    </div>
  );
}

/* ---- The task from ManageBac, in Spectra -------------------------------- */

/** The task as Spectra shows it: the app's school task card. */
export function SchoolTask({ subject, name }: { subject: Subject; name: string }) {
  return (
    <div className="wk-task school-task" style={{ "--class-ink": subject.colours[0], "--task-ink": subject.colours[0] } as CSSProperties}>
      <p className="school-task-class"><span className="school-task-dot" />{subject.course}</p>
      <div className="school-task-top">
        <span className="task-check school-task-check" />
        <h2 className="school-task-title"><span>{name}</span></h2>
      </div>
      <p className="school-task-when">Due Friday 12 March, 23:59 <span className="school-task-away">In 5 days</span></p>
      <section className="task-brief school-task-brief">
        <p className="task-brief-head">What your teacher asked</p>
        <p className="task-brief-text">{subject.brief.task}</p>
      </section>
      <div>
        <p className="school-task-label">Your work</p>
        <span className="school-task-plan" data-k="plan"><Icon name="checklist" size={16} />Make a plan for this</span>
      </div>
      <p className="wk-task-from"><Check className="size-3.5" />Synced from ManageBac just now</p>
    </div>
  );
}

/* ---- The calendar ------------------------------------------------------- */

const hours = Array.from({ length: WEEK.to - WEEK.from }, (_, index) => WEEK.from + index);
const span = (at: number, long: number) => ({
  top: `${((at - WEEK.from) / (WEEK.to - WEEK.from)) * 100}%`,
  height: `calc(${(long / (WEEK.to - WEEK.from)) * 100}% - 3px)`,
});
const clockWords = (at: number) => `${Math.floor(at) - 12}:${String(Math.round((at % 1) * 60)).padStart(2, "0")}`;
const times = (at: number, long: number) => `${clockWords(at)} – ${clockWords(at + long)} PM`;

/** The app's week, from the end of lessons to the evening. */
export function Calendar({ subject, name }: { subject: Subject; name: string }) {
  return (
    <div className="wk-week" data-k="week">
      <div className="wk-week-bar">
        <span className="wk-week-today">Today</span>
        <ChevronLeft className="size-5" /><ChevronRight className="size-5" />
        <b>March</b>
        <span className="wk-week-views"><span>Day</span><span data-on="">Week</span><span>Month</span></span>
      </div>
      <div className="wk-week-hours">
        {hours.map((hour, index) => (index ? <span key={hour} style={{ top: `${(index / hours.length) * 100}%` }}>{hour - 12} PM</span> : null))}
      </div>
      {WEEK.days.map((day, index) => (
        <div key={day} className="wk-week-day" data-week-row data-today={index === 1 || undefined}>
          <p>{day}<b>{8 + index}</b></p>
          <div className="wk-week-lane">
            {WEEK.busy.filter((each) => each.day === index).map((each) => (
              <span key={each.name} className="wk-week-busy" data-week-busy style={{ ...span(each.at, each.for), "--ink": each.ink } as CSSProperties}>
                <small>{times(each.at, each.for)}</small>
                {each.name}
              </span>
            ))}
          </div>
        </div>
      ))}
      <div className="wk-week-over">
        {WEEK.work.map((each, index) => (
          <span key={each.day} className="wk-week-work" data-week-work style={{ ...span(each.at, each.for), left: `${each.day * 20}%` }}>
            <small>{times(each.at, each.for)}</small>
            <b>{subject.plan[index]}</b>
            <i>{name}</i>
          </span>
        ))}
      </div>
    </div>
  );
}
