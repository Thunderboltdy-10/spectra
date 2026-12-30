import type { ReactNode } from "react";
import type { Subject } from "./film/subjects";
import { Figure, NotesInk, SourcePicture } from "./figures";
import { StudioTop } from "./workbars";

/*
 * The five papers of a piece of work, each looking like what it is: a task, a
 * PDF, a Word document, a whiteboard and a page of OneNote. In the sleeve and
 * open in an editor it is the same sheet, only nearer or further away.
 */

/** The student's draft, as Spectra or Word sets it. The stage types into it through its `data-k` marks. */
export function Draft({ subject, look }: { subject: Subject; look: "spectra" | "word" }) {
  const { draft } = subject;
  return (
    <div className="wk-words wk-draft" data-look={look}>
      <h3>{draft.heading}</h3>
      <p data-k="opening">{draft.opening}</p>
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
      <p className="wk-words-name">{subject.course}</p>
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

/**
 * What the student found. The article is a web page saved as a PDF, with the
 * line a browser prints above and below it; the others are pages of a book.
 */
export function Source({ subject }: { subject: Subject }) {
  const { source } = subject;
  const web = subject.id === "economics";
  return (
    <div className="wk-words wk-source" data-source={subject.id}>
      <p className="wk-print">{web ? <><span>05/03/2027, 17:04</span><span>{source.title} | {source.from}</span></> : <span>{source.from}</span>}</p>
      {web ? <p className="wk-masthead">{source.from}</p> : null}
      <h3>{source.title}</h3>
      {web ? <p className="wk-byline">Business<span>4 March 2027</span></p> : null}
      <SourcePicture of={subject.id} />
      <p>{source.before}</p>
      <p><mark className="wk-key" data-k="key">{source.key}</mark></p>
      <p>{source.after}</p>
      <p>{source.more}</p>
      <p className="wk-print" data-foot=""><span>{source.address}</span>{web ? <span>1/2</span> : null}</p>
    </div>
  );
}

/** A page of OneNote: its title, the line and date under it, typing and ink. */
export function Notes({ subject }: { subject: Subject }) {
  const { notes } = subject;
  return (
    <div className="wk-words wk-notes">
      <h3>{notes.title}</h3>
      <p className="wk-notes-date"><span>Tuesday, March 2, 2027</span><span>10:42 AM</span></p>
      <ul>{notes.lines.map((line, index) => <li key={line}><span data-marked={index === 1 || undefined}>{line}</span></li>)}</ul>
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
      <div className="wk-board-top"><StudioTop title={subject.board.title} /></div>
      <div className="wk-board">
        <div className="wk-board-fit">
          <Figure of={subject.id} />
          {children}
        </div>
      </div>
    </>
  );
}
