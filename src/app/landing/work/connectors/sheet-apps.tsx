"use client";

import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { CHART, type Reading } from "./book";
import { F, G, type FluentGlyph, type GoogleGlyph } from "./glyphs";
import { AppIcon } from "./icons";

/*
 * Google Sheets and Excel on the web, as they are: their bars, their grid and
 * the columns they draw. The grid is there to be typed in.
 */

export type SheetApp = { title: string; read: Reading; at: string; onAt: (address: string) => void; onWrite: (address: string, text: string) => void };

const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

/** The cells, and the columns over them. */
function Grid({ of, read, at, onAt, onWrite, widths, rowHeight, side, rows }: SheetApp & { of: "google" | "excel"; widths: number[]; rowHeight: number; side: number; rows: number }) {
  const field = useRef<HTMLInputElement>(null);
  /** Only a press here takes the keyboard: the page moves about in the grid by itself too. */
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, [at]);
  const column = at.charCodeAt(0) - 65;
  const row = Number(at.slice(1));
  const left = (index: number) => widths.slice(0, index).reduce((sum, width) => sum + width, 0);
  const go = (columns: number, down: number) => {
    pressed.current = true;
    onAt(`${LETTERS[Math.max(0, Math.min(2, column + columns))]}${Math.max(1, Math.min(rows, row + down))}`);
  };
  const onKey = (event: KeyboardEvent) => {
    const step = ({ Enter: [0, 1], ArrowDown: [0, 1], ArrowUp: [0, -1], Tab: [1, 0] } as Record<string, [number, number]>)[event.key];
    if (!step) return;
    event.preventDefault();
    go(...step);
  };
  return (
    <div className="cn-grid" data-of={of} style={{ "--side": `${side}px`, "--row": `${rowHeight}px` } as CSSProperties}>
      <div className="cn-grid-letters" aria-hidden>
        <i style={{ width: side }} />
        {widths.map((width, index) => <b key={index} style={{ width }} data-on={index === column || undefined}>{LETTERS[index]}</b>)}
      </div>
      <div className="cn-grid-rows">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="cn-grid-row">
            <b data-on={index + 1 === row || undefined} aria-hidden>{index + 1}</b>
            {widths.map((width, place) => {
              const address = `${LETTERS[place]}${index + 1}`;
              const cell = read.cell(address);
              return (
                <span
                  key={address}
                  data-cell={address}
                  data-number={cell.number || undefined}
                  style={{ width, fontWeight: cell.bold ? 700 : undefined, fontStyle: cell.italic ? "italic" : undefined }}
                  onClick={() => {
                    pressed.current = true;
                    if (at === address) field.current?.focus({ preventScroll: true });
                    onAt(address);
                  }}
                >
                  {cell.text}
                </span>
              );
            })}
          </div>
        ))}
        <div className="cn-grid-at" style={{ left: side + left(column) - 1, top: (row - 1) * rowHeight - 1, width: widths[column]! + 1, height: rowHeight + 1 }}>
          <input ref={field} aria-label={`Cell ${at}`} value={read.cell(at).raw} data-number={read.cell(at).number || undefined} onChange={(event) => onWrite(at, event.target.value)} onKeyDown={onKey} />
        </div>
        <Columns of={of} read={read} left={side + 18} top={rowHeight * 9 + 6} />
      </div>
    </div>
  );
}

/** The columns each of them draws from the numbers. */
function Columns({ of, read, left, top }: { of: "google" | "excel"; read: Reading; left: number; top: number }) {
  const { width, height } = CHART;
  const google = of === "google";
  const box = { left: 58, right: 24, top: google ? 52 : 46, bottom: 48 };
  const room = (width - box.left - box.right) / 5;
  const across = (index: number) => box.left + room * (index + 0.5);
  const step = Math.max(0, ...read.columns.map(({ y }) => y ?? 0)) > 16 ? 5 : 4;
  const tall = (value: number) => ((height - box.top - box.bottom) * value) / (step * 4);
  const floor = height - box.bottom;
  const wide = room * (google ? 0.62 : 0.46);
  const words = google ? "#757575" : "#595959";
  return (
    <svg className="cn-grid-chart" viewBox={`0 0 ${width} ${height}`} style={{ left, top, width, height }} role="img" aria-label={read.title}>
      <text x={google ? 18 : width / 2} y={google ? 30 : 29} textAnchor={google ? "start" : "middle"} fontSize={google ? 16 : 18} fill={words}>{read.title}</text>
      {[0, 1, 2, 3, 4].map((line) => (
        <g key={line}>
          <line x1={box.left} x2={width - box.right} y1={floor - tall(line * step)} y2={floor - tall(line * step)} stroke={line ? (google ? "#e0e0e0" : "#e3e3e3") : google ? "#333" : "#c9c9c9"} strokeWidth="1" />
          <text x={box.left - 9} y={floor - tall(line * step) + 4} textAnchor="end" fontSize="12" fill={google ? "#444" : words}>{line * step}</text>
        </g>
      ))}
      {read.columns.map(({ x, y }, index) => (
        <g key={index}>
          <rect className="cn-grid-column" x={across(index) - wide / 2} y={floor - tall(20)} width={wide} height={tall(20)} fill={google ? "#4285f4" : "#156082"} style={{ transform: `scaleY(${(y ?? 0) / 20})`, transformOrigin: `0 ${floor}px` }} />
          <text x={across(index)} y={floor + 18} textAnchor="middle" fontSize="12" fill={google ? "#222" : words}>{x}</text>
        </g>
      ))}
      <text x={(box.left + width - box.right) / 2} y={height - 9} textAnchor="middle" fontSize="12" fill={google ? "#222" : words} fontStyle={google ? "italic" : undefined}>{read.cell("A1").text}</text>
    </svg>
  );
}

const Bar = ({ children, className }: { children: ReactNode; className: string }) => <div className={className} aria-hidden>{children}</div>;
const Gs = ({ of }: { of: GoogleGlyph[] }) => of.map((name) => <span key={name}><G of={name} size={18} /></span>);
const Rule = () => <i className="cn-rule" />;

export function GoogleSheets(props: SheetApp) {
  return (
    <div className="cn-gs">
      <Bar className="cn-gs-head">
        <AppIcon of="googleSheets" size={36} />
        <div>
          <p><b>{props.title}</b><G of="star" size={17} /><G of="moveTo" size={17} /><G of="cloud" size={17} /></p>
          <nav>{["File", "Edit", "View", "Insert", "Format", "Data", "Tools", "Extensions", "Help"].map((name) => <span key={name}>{name}</span>)}</nav>
        </div>
        <span className="cn-gs-round"><G of="comment" /></span>
        <span className="cn-gs-share"><G of="lock" size={18} />Share</span>
        <span className="cn-you">Y</span>
      </Bar>
      <Bar className="cn-gs-tools">
        <Gs of={["search", "undo", "redo", "paint"]} />
        <span className="cn-gs-word">100%<G of="down" size={18} /></span><Rule />
        <Gs of={["pound", "percent"]} /><span>123</span><Rule />
        <span className="cn-gs-word">Default…<G of="down" size={18} /></span><Rule />
        <Gs of={["minus"]} /><span className="cn-gs-size">10</span><Gs of={["plus"]} /><Rule />
        <Gs of={["bold", "italic", "strike", "colour"]} /><Rule />
        <Gs of={["fill", "borders", "more"]} />
      </Bar>
      <Bar className="cn-gs-formula"><b>{props.at}<G of="down" size={18} /></b><Rule /><em>fx</em><Rule /><span>{props.read.cell(props.at).raw}</span></Bar>
      <Grid {...props} of="google" widths={[160, 200, 178, 120, 120]} rowHeight={21} side={46} rows={24} />
      <Bar className="cn-gs-tabs"><span><G of="plus" /></span><span><G of="menu" /></span><b>Sheet1<G of="down" size={18} /></b></Bar>
    </div>
  );
}

const Fs = ({ of }: { of: FluentGlyph[] }) => of.map((name) => <span key={name}><F of={name} /></span>);

export function ExcelWeb(props: SheetApp) {
  return (
    <div className="cn-xl">
      <Bar className="cn-xl-head">
        <F of="launcher" />
        <AppIcon of="excel" size={24} />
        <b>{props.title}</b><F of="sync" size={18} />
        <span className="cn-xl-search"><F of="search" size={16} />Search for tools, help and more</span>
        <F of="settings" />
        <span className="cn-you">Y</span>
      </Bar>
      <Bar className="cn-xl-tabs">
        {["File", "Home", "Insert", "Page Layout", "Formulas", "Data", "Review", "View"].map((name) => <span key={name} data-on={name === "Home" || undefined}>{name}</span>)}
        <span className="cn-xl-share"><F of="share" size={16} />Share</span>
      </Bar>
      <Bar className="cn-xl-tools">
        <Fs of={["undo", "paste", "paint"]} /><Rule />
        <span className="cn-xl-pick" data-wide="">Aptos Narrow<F of="down" size={12} /></span><span className="cn-xl-pick">11<F of="down" size={12} /></span>
        <Fs of={["bold", "italic", "underline", "border", "fill", "colour"]} /><Rule />
        <Fs of={["alignLeft", "wrap", "merge"]} /><Rule />
        <Fs of={["sum", "more"]} />
      </Bar>
      <Bar className="cn-xl-formula"><b>{props.at}<F of="down" size={12} /></b><em>fx</em><span>{props.read.cell(props.at).raw}</span></Bar>
      <Grid {...props} of="excel" widths={[160, 200, 178, 120, 120]} rowHeight={20} side={30} rows={25} />
      <Bar className="cn-xl-sheets"><F of="menu" size={16} /><b>Sheet1</b><F of="plus" size={16} /></Bar>
    </div>
  );
}
