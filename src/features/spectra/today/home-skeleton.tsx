import { Skeleton } from "@/components/ui/skeleton";

const line = "rounded-full bg-[var(--bg-tertiary)]";

/** Home on its way: the greeting, the morning's lines, the week, then the work to pick up. */
export function HomeSkeleton() {
  return (
    <div className="h-full min-h-0 overflow-hidden" role="status" aria-label="Opening Home" data-spectra-app-surface="true">
      <div className="today mx-auto flex max-w-[1480px] flex-wrap gap-x-12 gap-y-14 px-4 pt-4 sm:px-6">
        <div data-life-ghost className="w-full max-w-[760px] pt-2">
          <Skeleton bar className={`h-10 w-72 ${line}`} />
          <Skeleton bar className={`mt-5 h-4 w-96 max-w-full ${line}`} />
        </div>
        <MorningSkeleton />
        <div data-life-ghost className="grid h-[200px] w-full grid-cols-7 gap-3 max-sm:grid-cols-3">
          {Array.from({ length: 7 }, (_, day) => (
            <span key={day} className="min-w-0 space-y-3 max-sm:[&:nth-child(n+4)]:hidden">
              <Skeleton bar className="h-8 w-9" />
              <Skeleton bar className={`h-3 w-4/5 ${line}`} />
              {day % 2 ? null : <Skeleton bar className={`h-3 w-3/5 ${line}`} />}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The brief on its way: its story, then its moves. */
export function MorningSkeleton() {
  return (
    <div data-life-ghost aria-hidden className="w-full max-w-[760px]">
      {[92, 86, 94, 58].map((width, index) => (
        <Skeleton bar key={index} className={`mt-3.5 h-4 ${line}`} style={{ width: `${width}%` }} />
      ))}
      <span className="mt-10 grid gap-6">
        {[46, 54, 40].map((width, index) => (
          <span key={index} className="flex items-center gap-4">
            <Skeleton bar className="size-8 shrink-0" />
            <span className="min-w-0 flex-1 space-y-2">
              <Skeleton bar className={`h-3.5 ${line}`} style={{ width: `${width}%` }} />
              <Skeleton bar className={`h-2.5 ${line}`} style={{ width: `${width + 22}%` }} />
            </span>
          </span>
        ))}
      </span>
    </div>
  );
}
