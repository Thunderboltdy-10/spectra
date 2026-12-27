"use client";

import { dayAt } from "../../world/story";
import { F, G } from "./glyphs";
import type { Provider, Task } from "./outside";

/* Google Tasks and Microsoft To Do on the web: a list, ticked and added to. */

export type TaskApp = { tasks: Task[]; draft: string; onDraft: (title: string) => void; onAdd: () => void; onTick: (id: string, done: boolean) => void };

const when = (at: number, of: Provider) => (at === dayAt(1, 0) ? "Tomorrow" : new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" }).format(at).replace(",", of === "google" ? "," : ""));

function Field({ draft, onDraft, onAdd }: Pick<TaskApp, "draft" | "onDraft" | "onAdd">) {
  return <input data-task-new="" aria-label="Add a task" placeholder="Add a task" value={draft} onChange={(event) => onDraft(event.target.value)} onKeyDown={(event) => event.key === "Enter" && onAdd()} />;
}

export function GoogleTasks({ tasks, onTick, ...field }: TaskApp) {
  const row = ({ id, title, dueAt, done }: Task) => (
    <li key={id} data-task={id} data-done={done || undefined}>
      <button type="button" aria-label={done ? `Mark ${title} not done` : `Mark ${title} done`} onClick={() => onTick(id, !done)}>{done ? <G of="task" size={22} /> : null}</button>
      <div><b>{title}</b>{dueAt && !done ? <small>{when(dueAt, "google")}</small> : null}</div>
    </li>
  );
  const done = tasks.filter((task) => task.done);
  return (
    <div className="cn-tk cn-gt">
      <header aria-hidden><b>My Tasks</b><G of="more" /></header>
      <div className="cn-gt-add"><G of="addTask" /><Field {...field} /></div>
      <ul>{tasks.filter((task) => !task.done).map(row)}</ul>
      {done.length ? <><h5><G of="expand" />Completed ({done.length})</h5><ul>{done.map(row)}</ul></> : null}
    </div>
  );
}

export function ToDo({ tasks, onTick, ...field }: TaskApp) {
  const row = ({ id, title, dueAt, done }: Task) => (
    <li key={id} data-task={id} data-done={done || undefined}>
      <button type="button" aria-label={done ? `Mark ${title} not done` : `Mark ${title} done`} onClick={() => onTick(id, !done)}><F of={done ? "circleDone" : "circle"} /></button>
      <div><b>{title}</b>{dueAt ? <small>{when(dueAt, "microsoft")}</small> : null}</div>
      <F of="star" size={18} />
    </li>
  );
  const done = tasks.filter((task) => task.done);
  return (
    <div className="cn-tk cn-td">
      <header aria-hidden><F of="home" size={24} /><b>Tasks</b><F of="more" /></header>
      <ul>{tasks.filter((task) => !task.done).map(row)}</ul>
      {done.length ? <><h5><F of="down" size={14} />Completed {done.length}</h5><ul>{done.map(row)}</ul></> : null}
      <div className="cn-td-add"><F of="plus" /><Field {...field} /></div>
    </div>
  );
}
