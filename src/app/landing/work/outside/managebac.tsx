import type { Subject } from "../film/subjects";
import { Chrome, ManageBacMark } from "./chrome";
import { Web, type WebIcon } from "./marks";
import type { Os } from "./os";

/*
 * ManageBac's "Tasks & Deadlines" as a student sees it, redrawn from its own
 * help pages: the same bar, menu, card, tags and sizes.
 */

const MENU: [WebIcon | null, string][] = [
  [null, "My Workspace"], ["work", "Portfolio"], ["planner", "Exams Planner"], ["school", "Year Groups"], ["map", "Classes"], ["box", "Groups"], ["explore", "Explore"],
];

const Workspace = () => (
  <svg viewBox="0 0 20 20" width="22" height="22" fill="currentColor" aria-hidden>
    <path d="m10 .6 4.2 4.2L10 9 5.8 4.8zM4.8 5.8 9 10l-4.2 4.2L.6 10zM15.2 5.8l4.2 4.2-4.2 4.2L11 10zM10 11l4.2 4.2-4.2 4.2-4.2-4.2z" stroke="currentColor" strokeWidth="0.5" strokeLinejoin="round" />
  </svg>
);

type Tag = "Formative" | "Summative" | "HL" | "SL" | "Test" | "Exhibition";
export type Task = { title: string; when: string; of: string; tags: Tag[]; hue: "red" | "navy" | "amber" };

export function TaskLine({ task }: { task: Task }) {
  return (
    <>
      <span className="wx-mb-kind" data-hue={task.hue}><i><Web icon="task" size={18} /></i></span>
      <span className="wx-mb-words">
        <span><b>{task.title}</b><Web icon="info" size={18} /></span>
        <span className="wx-mb-meta">
          <Web icon="clock" size={18} />{task.when}
          <u>{task.of}</u>
          {task.tags.map((tag) => <em key={tag} data-tag={tag}>{tag}</em>)}
        </span>
      </span>
    </>
  );
}

export const taskOf = (subject: Subject, title: string): Task => ({
  title,
  when: "Mar 12, 11:59 PM",
  of: `IB DP ${subject.course} (DP 1)`,
  tags: [subject.course.endsWith("HL") ? "HL" : "SL", "Summative"],
  hue: "red",
});

const LATER: [string, Task][] = [
  ["Monday, Mar 15", { title: "Unit 4 Test", when: "Mar 15, 9:00 AM", of: "IB DP Mathematics: Analysis and Approaches (DP 1)", tags: ["Test"], hue: "amber" }],
  ["Thursday, Mar 18", { title: "Exhibition Draft", when: "Mar 18, 3:30 PM", of: "IB DP Theory of Knowledge (DP 1)", tags: ["Formative", "Exhibition"], hue: "navy" }],
];

const Waiting = () => <span className="wx-mb-state"><Web icon="clockFull" size={19} />Not Assessed Yet</span>;

/** `days` puts other tasks on it, under the days they are due. */
export function ManageBac({ subject, name, os, days }: { subject: Subject; name: string; os?: Os; days?: { day: string; id: string; task: Task }[] }) {
  return (
    <Chrome tab="Tasks & Deadlines | ManageBac" mark={<ManageBacMark />} host="yourschool.managebac.com" path="/student/tasks_and_deadlines" os={os}>
      <div className="wx-mb">
        <header>
          <span className="wx-mb-burger"><Web icon="menu" size={24} /></span>
          <span className="wx-mb-crest">YS</span>
          <b>Your School</b>
          <span className="wx-mb-search"><Web icon="search" size={21} />Search</span>
          <span className="wx-mb-add"><Web icon="addRound" size={24} /></span>
          <span className="wx-mb-count"><Web icon="bell" size={24} /><i>4</i></span>
          <span className="wx-mb-count"><Web icon="chat" size={24} /><i>1</i></span>
          <Web icon="help" size={24} />
          <svg viewBox="0 0 20 20" width="20" height="20" fill="currentColor" aria-hidden>{[0, 7, 14].flatMap((y) => [0, 7, 14].map((x) => <rect key={`${x}-${y}`} x={x + 0.4} y={y + 0.4} width="5.2" height="5.2" rx="0.8" />))}</svg>
          <span className="wx-mb-me">Y</span>
        </header>
        <nav>
          {MENU.map(([icon, words], index) => (
            <span key={words} data-on={index ? undefined : ""}>{icon ? <Web icon={icon} size={22} /> : <Workspace />}<b>{words}</b></span>
          ))}
        </nav>
        <main>
          <h4>Tasks & Deadlines</h4>
          <section>
            <div className="wx-mb-head">
              <h5>Tasks & Deadlines Overview</h5>
              <span className="wx-mb-tabs"><b data-on="">Upcoming</b><b>Past</b><b>Overdue</b></span>
              <span className="wx-mb-select">All Classes and Year Groups<Web icon="caret" size={20} /></span>
            </div>
            {days ? (
              <div className="wx-mb-list">
                {days.map(({ day, id, task }) => (
                  <div key={id} data-task={id}><p>{day}</p><div className="wx-mb-task"><TaskLine task={task} /><Waiting /></div></div>
                ))}
              </div>
            ) : (
            <div className="wx-mb-list">
              <p>Friday, Mar 12</p>
              <div className="wx-mb-task" data-k="mb-row" data-ours=""><TaskLine task={taskOf(subject, name)} /><Waiting /></div>
              {LATER.map(([day, task]) => (
                <div key={day}>
                  <p>{day}</p>
                  <div className="wx-mb-task"><TaskLine task={task} /><Waiting /></div>
                </div>
              ))}
            </div>
            )}
          </section>
        </main>
        <span className="wx-mb-side"><Web icon="reader" size={20} /></span>
      </div>
    </Chrome>
  );
}
