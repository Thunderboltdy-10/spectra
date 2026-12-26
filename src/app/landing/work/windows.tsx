import { ArrowLeft, ArrowRight, ArrowUp, Check, ChevronLeft, ChevronRight, ClipboardCheck, Lock, MessagesSquare, Paperclip, Plus, RotateCw, Undo2, X } from "@/components/icons/glyph-icons";
import type { CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { LivePrism } from "../spectra/prism/live-prism";
import { CLASSMATES, DAYS, WAITING, WEEK } from "./film/script";
import type { Subject } from "./film/subjects";

/*
 * The windows of the story, as they look in use. Spectra's own are the app's
 * markup and classes with nothing behind them, so they change when it does;
 * ManageBac's and Word's are drawn to be recognised by someone who uses them.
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

/* ---- Word --------------------------------------------------------------- */

export const WordFoot = ({ words }: { words: number }) => (
  <div className="wk-word-foot">
    <span>Page 1 of 2</span>
    <span>{words} words</span>
    <span>English</span>
    <span data-end="">100%</span>
  </div>
);

/* ---- ManageBac, and the same task in Spectra ---------------------------- */

const DEADLINES = [
  { month: "Mar", day: 15, title: "Maths AA unit test", kind: "Test" },
  { month: "Mar", day: 18, title: "TOK exhibition draft", kind: "Draft" },
] as const;

export function ManageBac({ subject, name }: { subject: Subject; name: string }) {
  return (
    <div className="wk-mb">
      <div className="wk-browser">
        <span className="wk-lights" aria-hidden><i /><i /><i /></span>
        <ArrowLeft className="size-4" /><ArrowRight className="size-4" data-off="" /><RotateCw className="size-4" />
        <span className="wk-browser-address"><Lock className="size-3" />yourschool.managebac.com</span>
        <Icon name="share" size={16} />
      </div>
      <div className="wk-mb-body">
        <nav>
          <b>ManageBac</b>
          <span>Home</span>
          <span data-on="">Classes</span>
          <span>Calendar</span>
          <span>Messages</span>
          <span>Portfolio</span>
        </nav>
        <main>
          <h4>{subject.course}</h4>
          <p className="wk-mb-tabs"><span>Overview</span><span>Units</span><span data-on="">Tasks and deadlines</span><span>Files</span></p>
          <p className="wk-mb-head">Upcoming</p>
          <div className="wk-mb-task" data-new="">
            <TaskRow day={12} month="Mar" title={name} kind="Summative" time="Friday, 23:59" />
          </div>
          {DEADLINES.map((task) => (
            <div key={task.title} className="wk-mb-task">
              <TaskRow {...task} time="09:00" />
            </div>
          ))}
        </main>
      </div>
    </div>
  );
}

export function TaskRow({ day, month, title, kind, time }: { day: number; month: string; title: string; kind: string; time: string }) {
  return (
    <>
      <span className="wk-mb-date"><small>{month}</small>{day}</span>
      <span className="wk-mb-words">
        <b>{title}</b>
        <span><i>{kind}</i>{time}</span>
      </span>
    </>
  );
}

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
      {DAYS.map((day, index) => (
        <div key={day.name} className="wk-week-day" data-week-row data-today={index === 1 || undefined}>
          <p>{day.short}<b>{8 + index}</b></p>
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

/* ---- Handing in, and marking -------------------------------------------- */

/** The app's question before a hand-in. The switch is `data-k="switch"`, thrown by the score. */
export function HandInQuestion({ subject, name }: { subject: Subject; name: string }) {
  return (
    <div className="wk-pop handin-pop" data-k="pop">
      <p className="handin-pop-title">Hand in {name}?</p>
      <p className="share-quiet">{subject.teacher} gets it as it is now. You can take it back until it is returned.</p>
      <div className="share-switch-row">
        <span>
          Include AI changes
          <span className="share-quiet">Shows which parts the AI wrote or changed.</span>
        </span>
        <span className="wk-switch" data-k="switch"><i /></span>
      </div>
      <div className="handin-pop-foot">
        <span className="wk-pop-no">Not yet</span>
        <span className="wk-pop-yes" data-k="pop-yes"><ClipboardCheck className="size-3.5" />Hand in</span>
      </div>
    </div>
  );
}

const hueOf = (index: number) => (index * 67 + 24) % 360;
const handed = CLASSMATES.length + 1 - WAITING.length;
const everyone = CLASSMATES.length + 1;
const RING = 2 * Math.PI * 38;

/** The teacher's side of an assignment: who has handed in, and the one that is open. */
export function MarkingDesk({ subject, name }: { subject: Subject; name: string }) {
  const rows = [{ name: "You", index: 23, waiting: false }, ...CLASSMATES.slice(0, 8).map((each, index) => ({ name: each, index, waiting: WAITING.includes(index) }))];
  return (
    <div className="wk-desk" data-k="desk" style={{ "--place-ink": subject.colours[0] } as CSSProperties}>
      <div className="wk-desk-side">
        <div className="wk-desk-count">
          <div className="handed-ring">
            <svg viewBox="0 0 84 84">
              <circle className="handed-ring-track" cx="42" cy="42" r="38" />
              <circle className="handed-ring-fill" cx="42" cy="42" r="38" strokeDasharray={RING} strokeDashoffset={RING * (1 - handed / everyone)} />
            </svg>
            <span className="handed-ring-count"><strong>{handed}</strong><span>of {everyone}</span></span>
          </div>
          <p><b>{name}</b>Due Friday 12 March</p>
        </div>
        <p className="assignment-section-title">Hand-ins</p>
        <div className="wk-desk-rows">
          {rows.map((row) => (
            <div key={row.name} className="roster-row" data-active={row.name === "You" || undefined} data-waiting={row.waiting || undefined}>
              <span className="roster-face" style={{ "--face-hue": hueOf(row.index) } as CSSProperties}>{row.name.slice(0, 1)}</span>
              <span className="roster-name">{row.name}</span>
              <span className="roster-state" data-state={row.waiting ? "waiting" : "handed_in"} data-k={row.name === "You" ? "our-state" : undefined}>{row.waiting ? "Not yet" : "Handed in"}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="wk-desk-paper" />
      <div className="wk-desk-mark">
        <div className="handin-pane-head">
          <span className="roster-face" style={{ "--face-hue": hueOf(23) } as CSSProperties}>Y</span>
          <div>
            <p className="handin-pane-name">You</p>
            <p className="handin-pane-when">Handed in Friday, 8:12</p>
          </div>
          <X className="size-4" />
        </div>
        <div className="handin-ai" data-k="ai">
          <p><ChevronRight className="size-3.5" />What Spectra wrote or changed (1)</p>
          <div data-k="ai-line"><p>{subject.draft.found}</p></div>
        </div>
        <div className="handin-return">
          <div className="wk-desk-score">
            <span className="wk-field"><span data-k="score" /></span>
            /
            <span className="wk-field">{subject.mark.of}</span>
          </div>
          <span className="wk-field" data-tall=""><span data-k="feedback" /></span>
          <span className="wk-desk-return" data-k="return"><Undo2 className="size-4" /><span data-k="return-words">Return</span></span>
        </div>
      </div>
    </div>
  );
}

/** What the teacher's own agent says about a draft. */
export function CoachNote({ teacher, said, cites }: { teacher: string; said: string; cites: string }) {
  return (
    <div className="wk-review" data-k="review">
      <p className="wk-review-who"><Icon name="agent" size={17} />{teacher}&rsquo;s agent</p>
      <p>{said}</p>
      <span className="wk-review-from"><Icon name="document" size={14} />{cites}</span>
    </div>
  );
}
