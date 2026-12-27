import type { ReactNode } from "react";
import { Buttons, Lights } from "./chrome";
import { Office } from "./marks";
import type { Os } from "./os";

/*
 * Word with its Home tab open, on a Mac or on Windows, redrawn from
 * Microsoft's own pictures of it. The ribbon's two-coloured icons are drawn here; the rest are
 * Microsoft's Fluent icons (marks.tsx).
 */

const INK = "#3b3b3b";
const BLUE = "#2a8dd4";
const Draw = ({ size = 20, w = 20, children }: { size?: number; w?: number; children: ReactNode }) => (
  <svg viewBox={`0 0 ${w} 20`} width={(size * w) / 20} height={size} fill="none" stroke={INK} strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
);
const More = () => <span className="wx-word-more"><Office icon="down" size={11} /></span>;

const Paste = () => (
  <Draw size={34}>
    <path d="M6.6 3.4H3.7a.9.9 0 0 0-.9.9v11.8c0 .5.4.9.9.9H9" stroke="#e8912d" strokeWidth="1.5" />
    <path d="M10.7 3.4h2.9c.5 0 .9.4.9.9v2.4" stroke="#e8912d" strokeWidth="1.5" />
    <path d="M6.2 4.9V3.4h1.3a1.3 1.3 0 0 1 2.4 0h1.2v1.5z" fill="#f7f7f7" strokeWidth="0.9" />
    <path d="M10.2 8.2h6.9v9.6h-6.9z" fill="#fff" strokeWidth="1" />
  </Draw>
);
const Scissors = () => (
  <Draw><path d="m6.6 3 5.6 9.6M13.4 3 7.8 12.6" /><circle cx="6.3" cy="14.6" r="2.2" stroke={BLUE} strokeWidth="1.5" /><circle cx="13.7" cy="14.6" r="2.2" stroke={BLUE} strokeWidth="1.5" /></Draw>
);
const Painter = () => (
  <Draw><path d="m11.2 7.6 4.7-4.4 1.2 1.2-4.4 4.8" /><path d="m8.6 7.2 4.4 4.3-1.2 1.4-4.5-4.4z" /><path d="m7 9-4 3.2c1.8.3 2.6.7 2.9 2.1.4 1.7 1.6 2.6 3.6 2.8l2-4.1z" fill="#f2a65a" stroke="#dd7d1f" /></Draw>
);
const lines = (from: number, ys: number[], to = 18) => ys.map((y) => `M${from} ${y}H${to}`).join("");
const Bullets = () => <Draw><path d={lines(7.4, [4, 10, 16])} /><g fill={BLUE} stroke="none"><rect x="1.8" y="2.4" width="3.2" height="3.2" /><rect x="1.8" y="8.4" width="3.2" height="3.2" /><rect x="1.8" y="14.4" width="3.2" height="3.2" /></g></Draw>;
const Digits = ({ marks }: { marks: [string, number, number][] }) => (
  <g fill={BLUE} stroke="none" fontSize="6.6" fontWeight="600">{marks.map(([text, x, y]) => <text key={text} x={x} y={y}>{text}</text>)}</g>
);
const Numbers = () => <Draw><path d={lines(7.4, [4, 10, 16])} /><Digits marks={[["1", 1.6, 6.2], ["2", 1.6, 12.4], ["3", 1.6, 18.6]]} /></Draw>;
const Levels = () => <Draw><path d="M6 4h12M9 10h9M12 16h6" /><Digits marks={[["1", 0.6, 6.2], ["a", 3.8, 12.3], ["i", 8, 18.4]]} /></Draw>;
const Indent = ({ back = false }: { back?: boolean }) => (
  <Draw><path d="M2 3.4h16M10.4 7.8H18M10.4 12.2H18M2 16.6h16" /><path d={back ? "M8 10H2.2m2.4-2.4L2.2 10l2.4 2.4" : "M2 10h5.8M5.4 7.6 7.8 10l-2.4 2.4"} stroke={BLUE} strokeWidth="1.5" /></Draw>
);
const Sort = () => <Draw><path d="M14.6 3v13.6m-2.6-2.7 2.6 2.7 2.6-2.7" /><g stroke="none" fontSize="9.4" fontWeight="600"><text x="2.2" y="8.8" fill={BLUE}>A</text><text x="2.6" y="18" fill={INK}>Z</text></g></Draw>;
const Rows = () => <Draw><path d={lines(9, [4, 8, 12, 16])} /><path d="M4 3v14M1.9 5.1 4 3l2.1 2.1M1.9 14.9 4 17l2.1-2.1" stroke={BLUE} strokeWidth="1.5" /></Draw>;
const Outlined = () => <Draw size={22}><path d="M3.4 16.6 8.7 3.2h2.6l5.3 13.4h-3l-1.2-3.4H7.5l-1.2 3.4zM8.4 10.7h3.2L10 6z" stroke="#1f6fd1" strokeWidth="1.3" /></Draw>;
const Marker = () => <Draw><path d="m7.6 9.6 6-6.4 2.6 2.4-5.8 6.6-3.6 1z" /><path d="m7.6 9.6-1.2 3.2" /><path d="M2 17.4h16" stroke="#fff200" strokeWidth="3.4" strokeLinecap="butt" /></Draw>;
const Inked = () => <Draw><path d="M5.6 12.6 9.4 3h1.2l3.8 9.6M7 9.4h6" /><path d="M2 17.4h16" stroke="#e8322b" strokeWidth="3.4" strokeLinecap="butt" /></Draw>;
const Clear = () => <Draw><path d="M2.6 14.6 7.2 3.2h1.2l3 7.4M4.2 10.6h5" /><path d="m11 14.4 4-4 2.9 2.8-4 4h-1.6z" fill="#e6c8ee" stroke="#a24db5" /></Draw>;
const Pane = () => <Draw size={32}><path d="M16.8 9V2.8H2.8v14.4h5" strokeWidth="0.9" /><path d="m17.6 7.8-5.4 5.8 1 .9 5.2-5.9z" strokeWidth="0.8" fill="#f7f7f7" /><path d="M11.8 13.8c-1.7.2-1.6 1.9-3.2 3 2 .9 4.3 0 4.5-2.100z" fill={BLUE} stroke={BLUE} strokeWidth="0.6" /></Draw>;
const Mic = () => <Draw size={32}><rect x="7.4" y="2" width="5.2" height="10" rx="2.6" fill="#7cc0ee" stroke="#4796cf" strokeWidth="0.7" /><path d="M5 9.600a5 5 0 0 0 10 0M10 14.600v3M7.4 17.600h5.2" strokeWidth="0.9" /></Draw>;
const AddIns = () => <Draw size={32}><path d="M2.8 2.800h6.400v6.400H2.800zM10.8 2.800h6.400v6.400h-6.400zM2.8 10.800h6.400v6.400H2.800zM10.8 10.800h6.400v6.400h-6.400z" stroke="#e0705a" strokeWidth="1.1" /></Draw>;
const Editor = () => <Draw size={32}><path d="m3.6 14.6 7.2-11.2 2.8 1.8-7.2 11-3.4 1.700z" stroke="#1a5dbe" fill="#1a5dbe" strokeWidth="0.8" /><path d="M12.4 9.800h4.600M10.6 13.200h5.400M9 16.600h4.8" stroke="#1a5dbe" strokeWidth="1.7" /></Draw>;
const Doc = () => (
  <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden><path d="M7 1.500h7l4 4v13H7z" fill="#fff" stroke="#8c8c8c" strokeWidth="0.9" /><path d="M14 1.500v4h4" fill="none" stroke="#8c8c8c" strokeWidth="0.9" /><path d="M13.5 9.500h3M13.5 12h3M13.5 14.500h3" stroke="#2b7cd3" strokeWidth="1.2" /><rect x="1" y="6" width="10.5" height="10" rx="1.2" fill="#185abd" /><path d="m3.2 8.6 1.3 4.9 1.7-4.6 1.7 4.6 1.3-4.9" fill="none" stroke="#fff" strokeWidth="1.3" strokeLinejoin="round" /></svg>
);

const STYLES = [["Normal", 0], ["No Spacing", 0], ["Heading 1", 1]] as const;

const TABS: Record<Os, string[]> = {
  mac: ["Home", "Insert", "Draw", "Design", "Layout", "References", "Mailings", "Review", "View"],
  windows: ["File", "Home", "Insert", "Draw", "Design", "Layout", "References", "Mailings", "Review", "View", "Help"],
};

export function WordTop({ name, os = "mac", state = "Saved", font = "Calibri (Body)", onClose }: { name: string; os?: Os; state?: string; /** What the page is written in. */ font?: string; onClose?: () => void }) {
  const mac = os === "mac";
  return (
    <div className="wx-word" data-os={os}>
      <div className="wx-word-title">
        {mac ? <Lights onClose={onClose} /> : <Doc />}
        <span className="wx-word-quick">
          AutoSave<i className="wx-word-toggle" />
          <Office icon="home" /><Office icon="saveSync" /><span><Office icon="undo" /><Office icon="down" size={12} /></span><Office icon="redo" /><Office icon="print" /><Office icon="more" />
        </span>
        <span className="wx-word-name">{mac ? <Doc /> : null}<b>{name}</b><Office icon="people" size={17} /><small data-k="word-state">• {state}</small><Office icon="down" size={12} /></span>
        <span className="wx-word-search"><Office icon="find" size={16} />{mac ? "Search (Cmd + Ctrl + U)" : "Search"}</span>
        {mac ? <Office icon="feedback" size={18} /> : <><i className="wx-word-me">Y</i><Buttons onClose={onClose} /></>}
      </div>
      <div className="wx-word-tabs">
        {TABS[os].map((tab) => (
          <span key={tab} data-on={tab === "Home" ? "" : undefined}>{tab}</span>
        ))}
        <span className="wx-word-act"><Office icon="comment" size={17} />Comments</span>
        <span className="wx-word-act"><Office icon="pen" size={17} />Editing<Office icon="down" size={12} /></span>
        <span className="wx-word-act" data-share=""><Office icon="shareOut" size={17} />Share<Office icon="down" size={12} /></span>
      </div>
      <div className="wx-word-ribbon">
        <span className="wx-word-group">
          <span className="wx-word-big"><span><Paste /><More /></span>Paste</span>
          <span className="wx-word-stack"><Scissors /><span><Office icon="copy" size={18} /><More /></span><Painter /></span>
        </span>
        <span className="wx-word-group" data-rows="">
          <span>
            <em data-wide="">{font}<Office icon="down" size={12} /></em><em>12<Office icon="down" size={12} /></em>
            <Office icon="bigger" /><Office icon="smaller" /><span className="wx-word-case">Aa<More /></span><Clear />
          </span>
          <span className="wx-word-letters">
            <b>B</b><i>I</i><u>U</u><More /><s>ab</s><span>x<sub>2</sub></span><span>x<sup>2</sup></span><Outlined /><More /><Marker /><More /><Inked /><More />
          </span>
        </span>
        <span className="wx-word-group" data-rows="">
          <span><Bullets /><More /><Numbers /><More /><Levels /><More /><Indent back /><Indent /><Sort /><span className="wx-word-pilcrow">¶</span></span>
          <span><span className="wx-word-on"><Office icon="left" /></span><Office icon="center" /><Office icon="right" /><Office icon="justify" /><Rows /><More /><Office icon="fill" /><More /><Office icon="borders" /><More /></span>
        </span>
        <span className="wx-word-styles">
          {STYLES.map(([style, kind], index) => (
            <span key={style} data-kind={kind} data-on={index ? undefined : ""}><b>{kind ? "AaBbCc" : "AaBbCcDd"}</b><small>{style}</small></span>
          ))}
          <Office icon="down" size={13} />
        </span>
        <span className="wx-word-big"><Pane />Styles<br />Pane</span>
        <span className="wx-word-big" data-line=""><Mic />Dictate</span>
        <span className="wx-word-big" data-line=""><AddIns />Add-ins</span>
        <span className="wx-word-big" data-line=""><Editor />Editor</span>
      </div>
    </div>
  );
}

export const WordFoot = ({ words, os = "mac" }: { words: number; os?: Os }) => (
  <div className="wx-word-foot" data-os={os}>
    <span>Page 1 of 2</span>
    <span>{words} words</span>
    <Office icon="proof" size={17} />
    <span>English (United Kingdom)</span>
    <span><Office icon="access" size={17} />Accessibility: Good to go</span>
    <span data-end=""><Office icon="focus" size={15} />Focus</span>
    <span className="wx-word-on"><Office icon="pageView" size={16} /></span>
    <Office icon="globe" size={17} /><Office icon="left" size={17} />
    <span className="wx-word-zoom">&minus;<i />+</span>
    <span>120%</span>
  </div>
);
