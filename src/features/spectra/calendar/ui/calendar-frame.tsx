"use client";

import { useRouter } from "next/navigation";
import type { IconName } from "@/components/icons";
import { PanelTabs } from "@/components/ui/side-panel";
import { subPagesOf } from "../../app-map";

/*
 * Calendar's two sub-pages (04, "The pages"): the calendar itself and
 * everything to do. Each is an address; moving between them keeps the header.
 */

const LOOK: Record<string, { icon: IconName }> = {
  calendar: { icon: "calendar" },
  "calendar.tasks": { icon: "checklist" },
};

export const CALENDAR_PAGES = subPagesOf("calendar").map((page) => ({ ...page, ...(LOOK[page.id] ?? LOOK.calendar) }));
export type CalendarPage = "calendar" | "calendar.tasks";

export function CalendarTabs({ current }: { current: CalendarPage }) {
  const router = useRouter();
  return (
    <PanelTabs
      label="Calendar pages"
      tabs={CALENDAR_PAGES}
      value={current}
      onChange={(id) => {
        const next = CALENDAR_PAGES.find((entry) => entry.id === id);
        if (next && next.id !== current) router.push(next.href, { scroll: false });
      }}
      className="cal-tabs"
    />
  );
}
