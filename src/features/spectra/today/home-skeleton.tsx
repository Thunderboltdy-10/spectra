import { Skeleton } from "@/components/ui/skeleton";

const line = "rounded-full bg-[var(--bg-tertiary)]";

/** Home on its way: the greeting, the morning's lines, the week, then the work to pick up. */
export function HomeSkeleton() {
  return (
    <div className="h-full min-h-0 overflow-hidden" role="status" aria-label="Opening Home" data-spectra-app-surface="true">
      <div className="today mx-auto flex max-w-[calc(1360px+48px)] flex-wrap gap-x-10 gap-y-9 px-4 pt-4 sm:px-6">
        <div data-life-ghost className="w-full max-w-[760px] pt-2">
          <Skeleton bar className={`h-10 w-72 ${line}`} />
          <Skeleton bar className={`mt-5 h-4 w-96 max-w-full ${line}`} />
        </div>
        <div className="min-w-0 flex-1 basis-[420px]">
          <MorningSkeleton />
        </div>
        <div data-life-ghost className="grid min-w-0 flex-1 basis-[420px] grid-cols-2 gap-8">
          <span className="space-y-4">
            <Skeleton bar className="h-11 w-14" />
            {[80, 62, 70].map((width) => (
              <Skeleton bar key={width} className={`h-3 ${line}`} style={{ width: `${width}%` }} />
            ))}
          </span>
          <span className="grid gap-5">
            {[70, 48, 82, 40, 64, 54].map((width) => (
              <Skeleton bar key={width} className={`h-3 ${line}`} style={{ width: `${width}%` }} />
            ))}
          </span>
        </div>
      </div>
    </div>
  );
}

/** The brief on its way: its suggestions. */
export function MorningSkeleton() {
  return (
    <div data-life-ghost aria-hidden className="w-full">
      <span className="grid gap-6">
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
