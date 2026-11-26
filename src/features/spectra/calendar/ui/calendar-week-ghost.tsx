import { Skeleton } from "@/components/ui/skeleton";

/** While the week loads: its days as ghosts, so it opens with what is in it rather than empty. */
export function CalendarWeekGhost({ span }: { span: number }) {
  return (
    <div className="spectra-calendar-ghost" role="status" aria-label="Loading the week" style={{ ["--ghost-days" as string]: span }}>
      {Array.from({ length: span }, (_, day) => (
        <div key={day} data-life-ghost className="spectra-calendar-ghost-day">
          <Skeleton bar className="h-4 w-1/3" />
          <Skeleton bar className="h-6 w-2/3" />
          {day % 2 ? <Skeleton bar className="mt-16 h-6 w-full" /> : <Skeleton bar className="mt-28 h-6 w-4/5" />}
        </div>
      ))}
    </div>
  );
}
