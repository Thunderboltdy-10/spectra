"use client";

import Image, { type StaticImageData } from "next/image";
import { ManageBacMark } from "../outside/chrome";
import drive from "./icons/drive.svg";
import excel from "./icons/excel.svg";
import gmail from "./icons/gmail.svg";
import googleCalendar from "./icons/google-calendar.svg";
import googleDocs from "./icons/google-docs.svg";
import googleSheets from "./icons/google-sheets.svg";
import googleSlides from "./icons/google-slides.svg";
import googleTasks from "./icons/google-tasks.svg";
import notion from "./icons/notion.svg";
import onedrive from "./icons/onedrive.svg";
import outlook from "./icons/outlook.svg";
import powerpoint from "./icons/powerpoint.svg";
import todo from "./icons/todo.svg";
import word from "./icons/word.svg";

/* The programs' own icons, as Google, Microsoft and Notion give them out. */

const PICTURES = { drive, excel, gmail, googleCalendar, googleDocs, googleSheets, googleSlides, googleTasks, notion, onedrive, outlook, powerpoint, todo, word } satisfies Record<string, StaticImageData>;
export type IconOf = keyof typeof PICTURES | "managebac";

export const AppIcon = ({ of, size }: { of: IconOf; size: number }) =>
  of === "managebac" ? <ManageBacMark size={size} /> : <Image src={PICTURES[of] as StaticImageData} alt="" width={size} height={size} unoptimized className="cn-icon" />;
