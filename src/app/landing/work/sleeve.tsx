import type { CSSProperties, ReactNode, Ref } from "react";
import { Icon } from "@/components/icons";
import { WorkCardBody, workCardStyle } from "@/features/spectra/components/work-card";
import type { PresentedWorkType } from "@/features/spectra/artifacts/presentation";
import type { WorkPreview } from "@/features/spectra/artifacts/work-preview";
import { CLASSMATES, WAITING } from "./film/script";

/** The front of the sleeve, with what it says at each point; the stage shows one at a time. */
export function SleeveFront({ name, titleRef }: { name: string; titleRef?: Ref<HTMLParagraphElement> }) {
  return (
    <>
      <span className="wk-sleeve-paper" aria-hidden />
      <div className="wk-sleeve-words">
        <p className="wk-sleeve-title" ref={titleRef}>
          {name}
        </p>
        <span className="wk-sleeve-due" data-k="due">Due Friday</span>
      </div>
      <div className="wk-sleeve-says">
        <p data-says="start">5 things in here. You finished the first part on Sunday.</p>
        <p data-says="next">
          You finished the first part on Sunday. <strong>Next: explain who pays most of the tax.</strong>
        </p>
        <p data-says="handed">
          <strong>Ready to hand in.</strong> The text and the diagram are finished.
        </p>
        <p data-says="sent">
          <strong>Handed in</strong> on Friday at 8:12.
        </p>
        <p data-says="returned">
          <strong>12 out of 14.</strong> Good use of the article. Next time, say more about the long run.
        </p>
      </div>
      <div className="wk-sleeve-foot">
        <span className="wk-press" data-k="press-continue">
          <Icon name="play" size={19} />
          Continue
        </span>
        <span className="wk-press" data-k="press-hand">
          <Icon name="send" size={19} />
          Hand in
        </span>
        <span className="wk-sleeve-from" data-k="from">From Ms Gonzalez</span>
      </div>
    </>
  );
}

/** One of the class's sleeves, small: a name, and a seal once it is in. */
export function ClassSleeve({ index }: { index: number }) {
  const waiting = WAITING.includes(index);
  return (
    <div className="wk-class-one" data-class={index} data-waiting={waiting || undefined}>
      <span className="wk-class-back" />
      <span className="wk-class-paper" />
      <span className="wk-class-front">
        <b>{CLASSMATES[index]}</b>
        <small>{waiting ? <>Not <span>handed in </span>yet</> : "Handed in"}</small>
      </span>
      <span className="wk-class-flap" />
      <span className="wk-class-seal" />
    </div>
  );
}

type Paper = { type: PresentedWorkType; title: string; nativeFormat?: string; preview: WorkPreview };
export type Kept = { title: string; due: string; soon?: boolean; last: string; next: string; papers: [Paper, Paper] };

export const KEPT: Kept[] = [
  {
    title: "History essay",
    due: "Due Monday",
    soon: true,
    last: "The plan is done.",
    next: "write the first paragraph.",
    papers: [
      { type: "document", title: "Plan", preview: { kind: "text", lines: ["How far was the Treaty of Versailles to blame for the crisis of 1923?", "1. What Germany had to pay", "2. The Ruhr"] } },
      { type: "flashcard_deck", title: "Weimar, 1919 to 1923", preview: { kind: "cards", count: 24, fronts: ["Why did France send troops into the Ruhr?"] } },
    ],
  },
  {
    title: "Biology lab report",
    due: "Due in 9 days",
    last: "Your results are in the table.",
    next: "explain the drop after 40 °C.",
    papers: [
      { type: "sheets", title: "Results", preview: { kind: "grid", rows: [["°C", "Rate", "Error"], ["20", "1.8", "0.1"], ["30", "3.4", "0.2"], ["40", "4.9", "0.2"], ["50", "1.2", "0.1"]] } },
      { type: "document", title: "Enzymes report", preview: { kind: "text", lines: ["We measured how fast the enzyme works at five temperatures.", "The rate went up until 40 °C."] } },
    ],
  },
  {
    title: "Spanish oral",
    due: "Due on 14 May",
    last: "You practised twice this week.",
    next: "learn the last six words.",
    papers: [
      { type: "quiz", title: "Practice questions", preview: { kind: "questions", count: 8, first: "¿Qué se ve en la foto?", options: ["Una fiesta en la calle", "Un mercado"] } },
      { type: "document", title: "Mis notas", preview: { kind: "text", lines: ["En la foto se ve una plaza llena de gente.", "Creo que es una fiesta del barrio."] } },
    ],
  },
];

/** A piece of work on the shelf: the app's own work card, as Home and the Library show it. */
export function KeptCard({ kept, children }: { kept: Kept; children?: ReactNode }) {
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
      {children}
    </article>
  );
}
