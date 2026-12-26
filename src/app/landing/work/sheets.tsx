import type { ReactNode } from "react";
import type { Subject } from "./film/subjects";
import { Figure, NotesInk, SourcePicture } from "./figures";
import { StudioTop } from "./workbars";

/*
 * The five papers of the assignment, each a real sheet with its own words, at
 * reading size. In the sleeve, on a teacher's desk and open in an editor it is
 * the same sheet, only nearer or further away.
 */

/** The student's draft. The stage types into it through its `data-k` marks. */
export function Draft({ subject, name }: { subject: Subject; name: string }) {
  const { draft } = subject;
  return (
    <div className="wk-words">
      <p className="wk-words-name">{name}</p>
      <h3>{draft.heading}</h3>
      <p>{draft.opening}</p>
      <p>
        {draft.before}
        <span data-k="typed" />
        <i className="wk-caret" data-k="caret-a" />
        <span className="wk-found" data-k="found" />
      </p>
      <p>
        <span data-k="word" />
        <i className="wk-caret" data-k="caret-b" />
      </p>
      <figure data-k="figure">
        <Figure of={subject.id} done />
      </figure>
    </div>
  );
}

export function Brief({ subject, name }: { subject: Subject; name: string }) {
  return (
    <div className="wk-words wk-brief">
      <p className="wk-words-name">{subject.teacher}, {subject.course}</p>
      <h3>{name}</h3>
      <p>{subject.brief.task}</p>
      <ul>
        {subject.brief.list.map(([what, marks]) => (
          <li key={what}><span>{what}</span>{marks ? <b>{marks}</b> : null}</li>
        ))}
      </ul>
      <p className="wk-brief-due">Hand it in by Friday.</p>
    </div>
  );
}

export function Source({ subject }: { subject: Subject }) {
  const { source } = subject;
  return (
    <div className="wk-words wk-article" data-source={subject.id}>
      <p className="wk-article-paper">{source.from}</p>
      <h3>{source.title}</h3>
      <div className="wk-article-photo" aria-hidden><SourcePicture of={subject.id} /></div>
      <p>{source.before}</p>
      <p><mark className="wk-key" data-k="key">{source.key}</mark></p>
      <p>{source.after}</p>
      <p>{source.more}</p>
    </div>
  );
}

export function Notes({ subject }: { subject: Subject }) {
  const { notes } = subject;
  return (
    <div className="wk-words wk-notes">
      <p className="wk-words-name">Class notes, Tuesday</p>
      <h3>{notes.title}</h3>
      <ul>{notes.lines.map((line) => <li key={line}>{line}</li>)}</ul>
      <NotesInk of={subject.id} />
      <p>{notes.last}</p>
    </div>
  );
}

/** The whiteboard, with room for what the two of them write on it. */
export function Board({ subject, children }: { subject: Subject; children?: ReactNode }) {
  return (
    <>
      <span className="wk-board-ground" />
      <div className="wk-board-top"><StudioTop kind="whiteboard" title={subject.board.title} /></div>
      <div className="wk-board">
        <div className="wk-board-fit">
          <Figure of={subject.id} />
          {children}
        </div>
      </div>
    </>
  );
}
