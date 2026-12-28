import type { CSSProperties, ReactNode } from "react";
import { M } from "./app-marks";
import type { Slot } from "./google";

/*
 * Pieces of Microsoft's own programs in a browser: Outlook's inbox and
 * calendar, Word, Excel and PowerPoint, and To Do. Drawn in their own sizes
 * and colours; whoever shows one decides how much of it is in view.
 */

type IconId = Parameters<typeof M>[0]["i"];
const Tools = ({ of }: { of: IconId[] }) => of.map((i) => <M key={i} i={i} size={18} />);

/** The bar over an Office file: its name, the tabs and the one-line ribbon. */
function Ribbon({ icon, name, tabs, children }: { icon: ReactNode; name: string; tabs: string[]; children: ReactNode }) {
  return (
    <>
      <div className="ms-head">{icon}<b>{name}</b><span>Saved</span><M i="chevronDown" size={14} /></div>
      <p className="ms-tabs">{tabs.map((each) => <span key={each} data-on={each === "Home" || undefined}>{each}</span>)}</p>
      <div className="ms-ribbon">{children}</div>
    </>
  );
}
const Letters = ({ font }: { font: string }) => (
  <><span className="ms-pick">{font}<M i="chevronDown" size={12} /></span><span className="ms-pick">11<M i="chevronDown" size={12} /></span><Tools of={["textBold", "textItalic", "textUnderline"]} /></>
);

export const WordPage = ({ icon, name, title, children }: { icon: ReactNode; name: string; title: string; children: ReactNode }) => (
  <div className="ms ms-word">
    <Ribbon icon={icon} name={name} tabs={["File", "Home", "Insert", "Layout", "References", "Review", "View", "Help"]}>
      <Tools of={["arrowUndo", "clipboardPaste", "paintBrush"]} /><i /><Letters font="Aptos" /><Tools of={["highlight", "textColor"]} /><i /><Tools of={["textBulletList", "textAlignLeft"]} />
    </Ribbon>
    <div className="ms-desk"><article><h5>{title}</h5>{children}</article></div>
  </div>
);

export function ExcelSheet({ icon, name, rows, at }: { icon: ReactNode; name: string; rows: (string | number)[][]; at: [number, number] }) {
  const letters = [..."ABCDEF"];
  return (
    <div className="ms ms-excel">
      <Ribbon icon={icon} name={name} tabs={["File", "Home", "Insert", "Share", "Page Layout", "Formulas", "Data", "Review"]}>
        <Tools of={["arrowUndo", "clipboardPaste", "paintBrush"]} /><i /><Letters font="Aptos Narrow" /><Tools of={["borderAll", "colorFill", "textColor"]} /><i /><Tools of={["textAlignLeft", "table", "autosum"]} />
      </Ribbon>
      <div className="ms-formula"><span>{letters[at[0]]}{at[1] + 1}<M i="chevronDown" size={12} /></span><i>fx</i><b>{rows[at[1]]?.[at[0]] ?? ""}</b></div>
      <table>
        <thead><tr><th />{letters.map((each, index) => <th key={each} data-on={index === at[0] || undefined}>{each}</th>)}</tr></thead>
        <tbody>
          {Array.from({ length: 9 }, (_, down) => (
            <tr key={down}>
              <th data-on={down === at[1] || undefined}>{down + 1}</th>
              {letters.map((each, across) => <td key={each} data-number={typeof rows[down]?.[across] === "number" || undefined} data-at={(across === at[0] && down === at[1]) || undefined}><span>{rows[down]?.[across]}</span></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const PowerPointDeck = ({ icon, name, slides, children }: { icon: ReactNode; name: string; slides: ReactNode[]; children: ReactNode }) => (
  <div className="ms ms-point">
    <Ribbon icon={icon} name={name} tabs={["File", "Home", "Insert", "Design", "Transitions", "Animations", "Slide Show"]}>
      <Tools of={["arrowUndo", "clipboardPaste"]} /><i /><span className="ms-new"><M i="slideAdd" size={18} />New Slide<M i="chevronDown" size={12} /></span><i /><Letters font="Aptos Display" /><i /><Tools of={["image", "shapes"]} />
    </Ribbon>
    <div className="ms-show">
      <ol>{slides.map((slide, index) => <li key={index} data-on={index ? undefined : ""}><small>{index + 1}</small><div>{slide}</div></li>)}</ol>
      <div>{children}</div>
    </div>
  </div>
);

const Suite = ({ name }: { name: string }) => (
  <div className="ms-suite">
    <svg viewBox="0 0 20 20" width="18" height="18" fill="currentColor" aria-hidden>{[2, 8.4, 14.8].flatMap((y) => [2, 8.4, 14.8].map((x) => <rect key={`${x}-${y}`} x={x} y={y} width="3.200" height="3.200" rx="0.700" />))}</svg>
    <b>{name}</b><span><M i="search" size={16} />Search</span>
  </div>
);

export type Post = { id: string; who: string; subject: string; words: string; when: string; unread?: boolean; fresh?: boolean; ink: string };
export const OutlookMail = ({ items }: { items: Post[] }) => (
  <div className="ms ms-mail">
    <Suite name="Outlook" />
    <div className="ms-mail-tools"><span className="ms-blue"><M i="mail" size={16} />New mail<M i="chevronDown" size={12} /></span><Tools of={["delete", "archive", "arrowReply", "mailRead", "flag"]} /></div>
    <section>
      <p className="ms-mail-tabs"><b>Focused</b><span>Other</span><i><M i="filter" size={16} /><M i="arrowSort" size={16} /></i></p>
      <ul>
        {items.map(({ id, who, subject, words, when, unread, fresh, ink }) => (
          <li key={id} data-unread={unread || undefined} data-fresh={fresh || undefined}>
            <div>
              <i style={{ "--ink": ink } as CSSProperties}>{who.split(" ").map((each) => each[0]).join("").slice(0, 2).toUpperCase()}</i>
              <p><b>{who}</b><span><strong>{subject}</strong><em>{when}</em></span><small>{words}</small></p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  </div>
);

const hour = (at: number) => `${((at + 11) % 12) + 1}`;
export function OutlookCalendar({ days, items, first, last }: { days: Date[]; items: Slot[]; first: number; last: number }) {
  return (
    <div className="ms ms-calendar">
      <div className="ms-mail-tools"><span className="ms-blue"><M i="calendarAdd" size={16} />New event<M i="chevronDown" size={12} /></span><span className="ms-flat"><M i="calendarLtr" size={16} />Today</span><Tools of={["chevronLeft", "chevronRight"]} /><strong>{days[0]!.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</strong></div>
      <div className="ms-week" style={{ "--days": days.length, "--hours": last - first } as CSSProperties}>
        <p className="ms-hours">{Array.from({ length: last - first }, (_, index) => <span key={index} style={{ "--at": index } as CSSProperties}>{hour(first + index)} PM</span>)}</p>
        {days.map((day, on) => (
          <div key={on} className="ms-day" data-today={on ? undefined : ""}>
            <p><b>{day.getDate()}</b><small>{day.toLocaleDateString("en-US", { weekday: "short" })}</small></p>
            <div>{items.filter((each) => each.on === on).map(({ id, title, from, hours, fresh }) => <span key={id} className="ms-event" data-fresh={fresh || undefined} style={{ "--at": from - first, "--long": hours } as CSSProperties}>{title}</span>)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export const MicrosoftToDo = ({ list, items }: { list: string; items: { id: string; title: string; due?: string; fresh?: boolean }[] }) => (
  <div className="ms ms-todo">
    <p><M i="home" size={22} /><b>{list}</b><M i="moreHorizontal" /></p>
    <ul>
      {items.map(({ id, title, due, fresh }) => (
        <li key={id} data-fresh={fresh || undefined}><span><M i="circle" size={20} /><M i="checkmark" size={14} /></span><div>{title}<small>Tasks{due ? <> · <M i="calendarLtr" size={12} /> {due}</> : null}</small></div><M i="star" size={18} /></li>
      ))}
    </ul>
    <p className="ms-todo-add"><M i="add" size={20} />Add a task</p>
  </div>
);
