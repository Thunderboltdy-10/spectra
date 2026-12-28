import type { CSSProperties, ReactNode } from "react";
import { G } from "./app-marks";

/*
 * Pieces of Google's own programs, as they are in a browser: Docs, Sheets and
 * Slides with their bars, Calendar's days, a message being written in Gmail,
 * Tasks and Drive. Drawn in their own sizes and colours; whoever shows one
 * decides how much of it is in view.
 */

type IconId = Parameters<typeof G>[0]["i"];
const Tools = ({ of }: { of: IconId[] }) => of.map((i) => <G key={i} i={i} size={18} />);
const Caret = () => <G i="arrowDropDown" size={18} />;

const MENUS = {
  docs: ["File", "Edit", "View", "Insert", "Format", "Tools", "Extensions", "Help"],
  sheets: ["File", "Edit", "View", "Insert", "Format", "Data", "Tools", "Extensions", "Help"],
  slides: ["File", "Edit", "View", "Insert", "Format", "Slide", "Arrange", "Tools", "Help"],
};

/** The bar over an editor: the file's name, the menus and the pill of tools. */
function Bar({ of, icon, name, children }: { of: keyof typeof MENUS; icon: ReactNode; name: string; children: ReactNode }) {
  return (
    <>
      <div className="gx-head">
        {icon}
        <div>
          <p><b>{name}</b><G i="star" size={18} /><G i="addToDrive" size={18} /></p>
          <p className="gx-menus">{MENUS[of].map((each) => <span key={each}>{each}</span>)}</p>
        </div>
      </div>
      <div className="gx-tools"><G i="search" size={18} /><Tools of={["undo", "redo", "print"]} />{children}</div>
    </>
  );
}

export const GoogleDocs = ({ icon, name, title, children }: { icon: ReactNode; name: string; title: string; children: ReactNode }) => (
  <div className="gx gx-docs">
    <Bar of="docs" icon={icon} name={name}>
      <Tools of={["spellcheck", "formatPaint"]} /><span>100%<Caret /></span><i /><span>Normal text<Caret /></span><i /><span>Arial<Caret /></span><i /><span><G i="remove" size={16} /><em>11</em><G i="add" size={16} /></span><i />
      <Tools of={["formatBold", "formatItalic", "formatUnderlined", "formatColorText", "inkPen", "link", "addComment", "image", "formatAlignLeft"]} />
    </Bar>
    <div className="gx-desk"><article><h5>{title}</h5>{children}</article></div>
  </div>
);

export function GoogleSheets({ icon, name, rows, at }: { icon: ReactNode; name: string; rows: (string | number)[][]; /** The cell that is chosen: across, down. */ at: [number, number] }) {
  const letters = [..."ABCDEF"];
  return (
    <div className="gx gx-sheets">
      <Bar of="sheets" icon={icon} name={name}>
        <Tools of={["formatPaint"]} /><span>100%<Caret /></span><i /><span>£</span><span>%</span><Tools of={["decimalDecrease", "decimalIncrease"]} /><i /><span>Default<Caret /></span><i /><Tools of={["formatBold", "formatItalic", "formatColorText", "formatColorFill", "borderAll"]} />
      </Bar>
      <div className="gx-formula"><span>{letters[at[0]]}{at[1] + 1}<Caret /></span><i>fx</i><b>{rows[at[1]]?.[at[0]] ?? ""}</b></div>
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

export const GoogleSlides = ({ icon, name, slides, children }: { icon: ReactNode; name: string; /** What stands small at the side. */ slides: ReactNode[]; children: ReactNode }) => (
  <div className="gx gx-slides">
    <Bar of="slides" icon={icon} name={name}>
      <i /><Tools of={["arrowSelectorTool", "textFields", "image", "category", "lineStart"]} /><i /><span>Background</span><i /><span>Layout</span><i /><span>Theme</span><i /><span>Transition</span>
    </Bar>
    <div className="gx-show">
      <ol>{slides.map((slide, index) => <li key={index} data-on={index ? undefined : ""}><small>{index + 1}</small><div>{slide}</div></li>)}</ol>
      <div>{children}</div>
    </div>
  </div>
);

export type Slot = { id: string; title: string; on: number; from: number; hours: number; ink?: string; fresh?: boolean };
const hour = (at: number) => `${((at + 11) % 12) + 1}`;
const span = (from: number, hours: number) => {
  const to = from + hours;
  const words = (at: number) => `${hour(Math.floor(at))}${at % 1 ? `:${String(Math.round((at % 1) * 60)).padStart(2, "0")}` : ""}`;
  return `${words(from)} – ${words(to)}pm`;
};

export function GoogleCalendar({ icon, days, items, first, last }: { icon: ReactNode; days: Date[]; items: Slot[]; first: number; last: number }) {
  return (
    <div className="gx gx-calendar">
      <div className="gx-top">
        <G i="menu" size={22} />{icon}<b>Calendar</b><span className="gx-today">Today</span><G i="chevronLeft" /><G i="chevronRight" />
        <strong>{days[0]!.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</strong>
        <span className="gx-end"><G i="search" size={22} /><G i="settings" size={22} /><span className="gx-today">{days.length} days<Caret /></span></span>
      </div>
      <div className="gx-week" style={{ "--days": days.length, "--hours": last - first } as CSSProperties}>
        <p className="gx-hours">{Array.from({ length: last - first - 1 }, (_, index) => <span key={index} style={{ "--at": index + 1 } as CSSProperties}>{hour(first + index + 1)} PM</span>)}</p>
        {days.map((day, on) => (
          <div key={on} className="gx-day" data-today={on ? undefined : ""}>
            <p><small>{day.toLocaleDateString("en-US", { weekday: "short" })}</small><b>{day.getDate()}</b></p>
            <div>
              {items.filter((each) => each.on === on).map(({ id, title, from, hours, ink, fresh }) => (
                <span key={id} className="gx-event" data-fresh={fresh || undefined} style={{ "--at": from - first, "--long": hours, "--ink": ink ?? "#039be5" } as CSSProperties}><b>{title}{hours > 1 ? null : <small>, {span(from, 0).split(" ")[0]}pm</small>}</b>{hours > 1 ? <small>{span(from, hours)}</small> : null}</span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export const GmailMessage = ({ to, subject, children }: { to: string; subject: string; children: ReactNode }) => (
  <div className="gx gx-gmail">
    <p className="gx-gmail-head"><b>New Message</b><G i="minimize" size={18} /><G i="openInFull" size={16} /><G i="close" size={18} /></p>
    <p><span className="gx-to"><i>{to[0]}</i>{to}</span></p>
    <p>{subject}</p>
    <div>{children}</div>
    <p className="gx-gmail-foot"><span className="gx-send">Send<i /><Caret /></span><Tools of={["formatColorText", "attachFile", "link", "insertEmoticon", "addToDrive", "image"]} /><G i="delete" size={18} /></p>
  </div>
);

export const GoogleTasks = ({ icon, list, items }: { icon: ReactNode; list: string; items: { id: string; title: string; due?: string; fresh?: boolean }[] }) => (
  <div className="gx gx-tasks">
    <p className="gx-tasks-top">{icon}<b>Tasks</b></p>
    <section>
      <p><b>{list}</b><G i="moreVert" /></p>
      <p className="gx-tasks-add"><G i="addTask" />Add a task</p>
      <ul>{items.map(({ id, title, due, fresh }) => <li key={id} data-fresh={fresh || undefined}><span><G i="radioButtonUnchecked" /><G i="check" ink="#0b57d0" /></span><div>{title}{due ? <em>{due}</em> : null}</div></li>)}</ul>
    </section>
  </div>
);

export const GoogleDrive = ({ icon, folders, files }: { icon: ReactNode; folders: string[]; files: { name: string; icon: ReactNode; face: ReactNode }[] }) => (
  <div className="gx gx-drive">
    <div className="gx-top">{icon}<b>Drive</b><span className="gx-find"><G i="search" />Search in Drive</span></div>
    <section>
      <p className="gx-drive-at"><b>My Drive</b><Caret /></p>
      <div className="gx-drive-folders">{folders.map((each) => <span key={each}><G i="folder" ink="#444746" /><b>{each}</b><G i="moreVert" size={18} /></span>)}</div>
      <div className="gx-drive-files">{files.map(({ name, icon: mark, face }) => <span key={name}><b>{mark}<i>{name}</i><G i="moreVert" size={18} /></b><div>{face}</div></span>)}</div>
    </section>
  </div>
);
