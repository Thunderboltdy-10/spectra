import type { ReactNode } from "react";

/** The top of a school task: its class, its tick and title, and when it is due. */
export const SchoolTaskHead = ({ place, title, tick, when, away, late = false, done = false }: {
  place: string;
  title: string;
  tick: ReactNode;
  /** "Due Friday 14 March, 23:59"; null when it has no day. */
  when: string | null;
  /** How far off it is, said short. */
  away?: string | null;
  late?: boolean;
  done?: boolean;
}) => (
  <>
    <p className="school-task-class">
      <span aria-hidden className="school-task-dot" />
      {place}
    </p>
    <div className="school-task-top">
      {tick}
      <h2 className="school-task-title">
        <span>{title}</span>
      </h2>
    </div>
    {when !== null ? (
      <p className="school-task-when">
        <span>{when}</span>
        {away ? <span className="school-task-away" data-late={late ? "" : undefined}>{away}</span> : null}
        {done ? <span className="school-task-away" data-done="">Done</span> : null}
      </p>
    ) : null}
  </>
);
