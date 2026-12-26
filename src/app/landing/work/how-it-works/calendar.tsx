"use client";

import dynamic from "next/dynamic";

/** The app's own calendar, read once a scene needs it. */
export const CalendarApplication = dynamic(() => import("@/features/spectra/calendar/ui/calendar-application").then((module) => module.CalendarApplication), {
  ssr: false,
  loading: () => <div className="sp-calendar-ghost" />,
});

/** What the calendar draws for something in it. */
export const blocksIn = (root: HTMLElement | null, title: string) => [...(root?.querySelectorAll<HTMLElement>("button[title]") ?? [])].filter((button) => button.title.includes(title));
