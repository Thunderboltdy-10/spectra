"use client";

import { useSearchParams } from "next/navigation";
import { CalendarApplication } from "@/features/spectra/calendar/ui/calendar-application";
import { calendarViewOf } from "@/features/spectra/calendar/domain/views";

export function CalendarRoute() {
  const params = useSearchParams();
  const at = Number(params.get("at"));
  return <CalendarApplication focusAt={Number.isFinite(at) && at > 0 ? at : undefined} view={calendarViewOf(params.get("view") ?? undefined)} />;
}
