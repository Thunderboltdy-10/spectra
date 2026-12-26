import type { Subject } from "./film/subjects";

/*
 * What the story stands on: a panel in the subject's colours, cut to leave
 * room for the words (film/panel.ts), with the subject's own large shapes
 * inside it. The score shapes the panel, moves what is in it and lets the
 * evening into it for the whiteboard.
 */

const Shapes = {
  /* Columns that climb. */
  economics: [
    <path key="far" d="M900 1300V240a80 80 0 0 1 80-80h720a80 80 0 0 1 80 80v1060z" />,
    <path key="mid" d="M-200 1300V860a70 70 0 0 1 70-70h350a70 70 0 0 0 70-70v-50a70 70 0 0 1 70-70h330a70 70 0 0 0 70-70v-60a70 70 0 0 1 70-70h330a70 70 0 0 0 70-70v-70a70 70 0 0 1 70-70h700v1070z" />,
    <path key="near" d="M-200 1300v-130a70 70 0 0 1 70-70h470a70 70 0 0 0 70-70v-60a70 70 0 0 1 70-70h360a70 70 0 0 0 70-70v-60a70 70 0 0 1 70-70h1100v600z" />,
  ],
  /* Cells, one dividing. */
  biology: [
    <g key="far"><circle cx="1240" cy="260" r="330" /></g>,
    <g key="mid"><path d="M420 640c0-150 120-230 240-230 110 0 130 60 210 60s110-60 220-60c130 0 240 90 240 230s-110 230-240 230c-110 0-140-60-220-60s-100 60-210 60c-120 0-240-80-240-230z" /></g>,
    <g key="near"><circle cx="220" cy="860" r="210" /><circle cx="1500" cy="880" r="120" /></g>,
  ],
  /* Arches, one inside the other. */
  history: [
    <g key="far"><path d="M640 1300V560a420 420 0 0 1 840 0v740z" /></g>,
    <g key="mid"><path d="M790 1300V600a270 270 0 0 1 540 0v700z" /></g>,
    <g key="near"><path d="M60 1300V800a200 200 0 0 1 400 0v500zM1510 1300V760a150 150 0 0 1 300 0v540z" /></g>,
  ],
} as const;

export function Backdrop({ subject }: { subject: Subject }) {
  return (
    <div className="wk-back" data-k="back" aria-hidden>
      <div className="wk-panel" data-k="panel">
        <span className="wk-panel-other" data-k="panel-other" />
        <div key={subject.id} className="wk-shapes">
          {Shapes[subject.id].map((shape, index) => (
            <svg key={index} viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" data-shape={index}>{shape}</svg>
          ))}
        </div>
        <span className="wk-night" data-k="night" />
      </div>
    </div>
  );
}
