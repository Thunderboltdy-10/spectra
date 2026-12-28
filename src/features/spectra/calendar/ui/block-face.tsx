import type { ReactNode } from "react";
import { Icon } from "@/components/icons";

/** What is written on a block of the calendar: when, what, and whose calendar it comes from. */
export const BlockFace = ({ from, until, title, provider, mark }: {
  from: string;
  until?: string | null;
  title: string;
  provider?: "google" | "microsoft" | null;
  /** After the time, such as a lock. */
  mark?: ReactNode;
}) => (
  <>
    <span className="spectra-calendar-block-time">
      {from}
      {until ? <span className="spectra-calendar-block-until"> – {until}</span> : null}
      {mark}
    </span>
    <span className="spectra-calendar-block-title">{title}</span>
    {provider ? <Icon name={provider === "google" ? "google" : "outlook"} size={11} className="cal-block-source" /> : null}
  </>
);
