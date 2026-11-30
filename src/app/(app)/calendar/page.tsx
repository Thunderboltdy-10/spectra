import { CalendarApplication } from "@/features/spectra/calendar/ui/calendar-application";
import { calendarViewOf } from "@/features/spectra/calendar/domain/views";

export const dynamic = "force-dynamic";

/**
 * ?at=<epoch ms> opens the calendar on that week (a card for an event Spectra
 * added links here); ?view= opens Day, Month or Timetable instead of Week.
 */
export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ at?: string; view?: string }> }) {
  const params = await searchParams;
  const at = Number(params.at);
  const view = calendarViewOf(params.view);
  return <CalendarApplication focusAt={Number.isFinite(at) && at > 0 ? at : undefined} view={view} />;
}
