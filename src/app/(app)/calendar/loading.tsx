import { PageHeader } from "@/components/ui/page-header";
import { CalendarWeekGhost } from "@/features/spectra/calendar/ui/calendar-week-ghost";

export default function Loading() {
  return (
    <div className="spectra-wave-y relative flex h-full min-h-0 flex-col overflow-hidden" aria-busy="true" data-spectra-app-surface="true">
      <div className="shrink-0 px-4 pb-3 pt-5 sm:px-6 lg:px-8 page-title-lane">
        <PageHeader title="Calendar" />
        <div className="spectra-calendar-toolbar mt-4" />
      </div>
      <CalendarWeekGhost span={7} />
    </div>
  );
}
