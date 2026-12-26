import type { CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { WorkCardBody, workCardStyle } from "@/features/spectra/components/work-card";
import type { Kept, Subject } from "./film/subjects";

/** The front of the sleeve, with what it says at each point; the stage shows one at a time. */
export function SleeveFront({ subject, name }: { subject: Subject; name: string }) {
  return (
    <>
      <span className="wk-sleeve-paper" aria-hidden />
      <div className="wk-sleeve-words">
        <p className="wk-sleeve-title">{name}</p>
        <span className="wk-sleeve-due" data-k="due">Due Friday</span>
      </div>
      <div className="wk-sleeve-says">
        <p data-says="start">{subject.says.start}</p>
        <p data-says="next">
          The opening is done. <strong>Next: {subject.says.next}</strong>
        </p>
        <p data-says="done">
          <strong>Finished.</strong> The draft, the diagram and your notes are in here.
        </p>
      </div>
      <div className="wk-sleeve-foot">
        <span className="wk-press" data-k="press-continue">
          <Icon name="play" size={19} />
          Continue
        </span>
      </div>
    </>
  );
}

/** A piece of work on the shelf: the app's own work card, as Home and the Library show it. */
type Paper = Kept["papers"][number];

export function KeptCard({ kept }: { kept: Kept }) {
  const hue = (paper: Paper) => (workCardStyle(paper.type, null, paper.title, paper.nativeFormat) as Record<string, string>)["--work-hue"];
  return (
    <article className="unit-card wk-kept" style={{ "--sleeve-a": hue(kept.papers[0]), "--sleeve-b": hue(kept.papers[1]) } as CSSProperties}>
      <div className="unit-card-papers" data-count={2}>
        {kept.papers.map((paper) => (
          <span key={paper.title} className="unit-card-paper" style={workCardStyle(paper.type, null, paper.title, paper.nativeFormat)}>
            <WorkCardBody bare type={paper.type} title={paper.title} nativeFormat={paper.nativeFormat} preview={paper.preview} />
          </span>
        ))}
      </div>
      <span aria-hidden className="unit-card-sleeve" />
      <div className="unit-card-words">
        <h3 className="unit-card-title">{kept.title}</h3>
        <span className="unit-card-due" data-soon={kept.soon || undefined}>{kept.due}</span>
        <p className="unit-card-line">
          <span>{kept.last} </span>
          <strong>Next: {kept.next}</strong>
        </p>
      </div>
    </article>
  );
}
