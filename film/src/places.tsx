import { memo, type CSSProperties, type ReactNode } from "react";
import { WorkFlap } from "@/features/spectra/work-units/finish/work-flap";
import { Icon } from "@/components/icons";
import { SUBJECTS } from "@/app/landing/work/film/subjects";
import { Board, Brief, Notes, Source } from "@/app/landing/work/sheets";
import { Figure } from "@/app/landing/work/figures";
import { SleeveFront } from "@/app/landing/work/sleeve";
import { Calendar } from "@/app/landing/work/windows";
import { DocumentTop } from "@/app/landing/work/workbars";
import { Draft } from "@/app/landing/work/sheets";
import { ManageBac } from "@/app/landing/work/outside/managebac";
import { Buttons, Chrome } from "@/app/landing/work/outside/chrome";
import { WordFoot, WordTop } from "@/app/landing/work/outside/word";
import { MARKS, NAMES, PDF } from "./titles";

/* The five programs the work is spread over, as they are on a student's own computer, and the papers that come out of them. */

export const WORK = SUBJECTS[0]!;
export const NAME = WORK.work;

function Word() {
  return (
    <div className="fl-word-window">
      <div className="fl-word-top"><WordTop name={NAME} os="windows" /></div>
      <div className="fl-word-page"><Draft subject={WORK} look="word" /></div>
      <div className="fl-word-foot"><WordFoot words={62} os="windows" /></div>
    </div>
  );
}

function Pdf() {
  return (
    <Chrome tab="One year of the sugar tax.pdf" mark={<PDF size={16} />} host="C:/Users/You/Downloads" path="/One year of the sugar tax.pdf" os="windows">
      <div className="fl-pdf">
        <div className="fl-pdf-bar"><b>One year of the sugar tax.pdf</b><span>1<i>/</i>2</span><span>&minus;<em>100%</em>+</span></div>
        <div className="fl-pdf-desk"><div className="fl-pdf-page"><Source subject={WORK} /></div></div>
      </div>
    </Chrome>
  );
}

const PENS = ["#262626", "#7719aa", "#d6336c", "#2f6fd0"];
function OneNote() {
  return (
    <div className="fl-note">
      <div className="fl-note-title"><Icon name="onenote" size={17} /><b>Elasticity - OneNote</b><Buttons /></div>
      <div className="fl-note-tabs">{["File", "Home", "Insert", "Draw", "History", "Review", "View", "Help"].map((tab) => <span key={tab} data-on={tab === "Draw" ? "" : undefined}>{tab}</span>)}</div>
      <div className="fl-note-ribbon">
        {PENS.map((ink, index) => (
          <svg key={ink} viewBox="0 0 20 40" width="22" height="44" style={{ translate: index === 1 ? "0 2px" : "0 12px" }}>
            <path d="M5 40V15h10v25z" fill={ink} /><path d="M5 15 9 4.5h2L15 15z" fill="#e6e2ea" stroke="#c9c4cf" strokeWidth=".6" /><path d="M8.700 5.200 10 1.500l1.300 3.700z" fill={ink} />
          </svg>
        ))}
      </div>
      <div className="fl-note-sections"><span>Economics</span><b>Elasticity</b><span>Markets</span><span>Taxes</span></div>
      <div className="fl-note-page"><Notes subject={WORK} /></div>
    </div>
  );
}

function Messages() {
  return (
    <div className="fl-chat">
      <div className="fl-chat-bar"><i>L</i><b>Leo<small>online</small></b><Buttons /></div>
      <div className="fl-chat-body">
        <p className="fl-chat-day">17 February</p>
        <p data-me="">Can you send me the diagram we drew?</p>
        <p className="fl-chat-dots" data-k="dots"><i /><i /><i /></p>
        <div className="fl-chat-photo" data-k="photo"><div><Figure of="economics" /></div><small>16:42</small></div>
      </div>
      <div className="fl-chat-field"><span>Message</span></div>
    </div>
  );
}

/** Its size, the light it gives off, and the one thing to look at in it (from its middle). */
export const PLACES: { body: ReactNode; w: number; h: number; hue: string; at: [x: number, y: number, rx: number, ry: number] }[] = [
  { body: <ManageBac subject={WORK} name={NAME} os="windows" />, w: 1240, h: 776, hue: "#b14d9a", at: [60, -28, 560, 150] },
  { body: <Pdf />, w: 1240, h: 776, hue: "#e2574a", at: [0, 110, 520, 170] },
  { body: <Word />, w: 1180, h: 776, hue: "#3f7fe0", at: [0, 110, 520, 210] },
  { body: <Messages />, w: 820, h: 776, hue: "#2fb573", at: [-70, 90, 460, 340] },
  { body: <OneNote />, w: 1080, h: 776, hue: "#9a48cf", at: [-60, 180, 520, 290] },
];

const One = memo(function One({ index }: { index: number }) {
  const { body, w, h, at } = PLACES[index]!;
  const Mark = MARKS[index]!;
  return (
    <>
      <div className="fl-window" data-window={index} style={{ width: w, height: h, marginLeft: -w / 2, marginTop: -h / 2 }}>
        {body}
        <span className="fl-gloss"><i data-gloss={index} /></span>
        <span className="fl-spot" data-spot={index} style={{ "--sx": `${w / 2 + at[0]}px`, "--sy": `${h / 2 + at[1]}px`, "--rx": `${at[2]}px`, "--ry": `${at[3]}px` } as CSSProperties} />
      </div>
      <p className="fl-name" data-name={index}><Mark size={34} />{NAMES[index]}</p>
    </>
  );
});

/** Everything that stands on the stage. It is filled in once; `play` moves it. */
export const World = memo(function World() {
  return (
    <>
      {PLACES.map((_, index) => <One key={index} index={index} />)}
      <div className="wk-world fl-world" style={{ "--wk-a": WORK.colours[0], "--wk-b": WORK.colours[1] } as CSSProperties}>
        <Calendar subject={WORK} name={NAME} />
        <span className="wk-glow" data-k="glow" />
        <div className="wk-sleeve-back" data-body="back" />
        <div className="wk-sleeve-flap" data-body="flap"><WorkFlap /></div>
        <canvas className="fl-prism" data-k="prism" width={640} height={640} />
        <div className="wk-sheet" data-sheet="0"><Brief subject={WORK} name={NAME} /></div>
        <div className="wk-sheet" data-sheet="1"><Source subject={WORK} /></div>
        <div className="wk-doc" data-sheet="2">
          <span className="wk-doc-mat" />
          <div className="wk-view" data-view="spectra">
            <div className="wk-doc-top"><DocumentTop title={NAME} /></div>
            <div className="wk-page"><Draft subject={WORK} look="spectra" /></div>
          </div>
        </div>
        <div className="wk-sheet wk-sheet-board" data-sheet="3"><Board subject={WORK} /></div>
        <div className="wk-sheet" data-sheet="4"><Notes subject={WORK} /></div>
        <div className="wk-sleeve-front" data-body="front"><SleeveFront subject={WORK} name={NAME} /></div>
      </div>
    </>
  );
});
