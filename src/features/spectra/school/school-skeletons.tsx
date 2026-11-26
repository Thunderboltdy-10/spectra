const ghostBar = "block animate-pulse rounded-full bg-[var(--bg-tertiary)]";

/** The week on its way: its seven days in place, so the strip that comes stands where its ghost stood. */
export function WeekStripSkeleton() {
  return (
    <ol data-life-ghost aria-hidden className="school-week">
      {Array.from({ length: 7 }, (_, day) => (
        <li key={day} className="school-week-day">
          <span data-life-ghost-bar className={`${ghostBar} h-2.5 w-7`} />
          <span data-life-ghost-bar className={`${ghostBar} mt-1 h-5 w-6`} />
        </li>
      ))}
    </ol>
  );
}

/** Tickets on their way, in the tickets' grid: a heading, then a few slips with a stamp, a title and a line. */
export function TicketsSkeleton({ count = 4, label = "Loading tasks" }: { count?: number; label?: string }) {
  return (
    <div role="status" aria-label={label}>
      <span data-life-ghost-bar className={`${ghostBar} mb-3 mt-8 h-4 w-28`} />
      <div className="school-tickets">
        {Array.from({ length: count }, (_, index) => (
          <div key={index} data-life-ghost className="school-ticket">
            <span data-life-ghost-bar className="block size-9 shrink-0 animate-pulse rounded-card bg-[var(--bg-tertiary)]" />
            <span className="min-w-0 flex-1 space-y-2 pt-1">
              <span data-life-ghost-bar className={`${ghostBar} h-3.5`} style={{ width: `${72 - ((index * 13) % 28)}%` }} />
              <span data-life-ghost-bar className={`${ghostBar} h-2.5`} style={{ width: `${44 - ((index * 7) % 14)}%` }} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** One class: its name, what it is, and the rows under it. */
export function ClassSkeleton({ rows = 5, label = "Loading the class" }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} data-life-ghost>
      <span data-life-ghost-bar className={`${ghostBar} mt-2 h-6 w-48`} />
      <span data-life-ghost-bar className={`${ghostBar} mt-3 h-3 w-32`} />
      <span className="mt-8 grid gap-5">
        {Array.from({ length: rows }, (_, index) => (
          <span key={index} className="flex items-center justify-between gap-4">
            <span data-life-ghost-bar className={`${ghostBar} h-3.5`} style={{ width: `${52 - ((index * 13) % 22)}%` }} />
            <span data-life-ghost-bar className={`${ghostBar} h-5 w-9 shrink-0`} />
          </span>
        ))}
      </span>
    </div>
  );
}

/** The classes a student chooses from: a tile for each. */
export function ClassTilesSkeleton({ count = 6, label = "Loading your classes" }: { count?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="school-tiles">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} data-life-ghost className="min-h-[132px] rounded-l-chip rounded-r-surface bg-[var(--bg-secondary)] p-5">
          <span data-life-ghost-bar className={`${ghostBar} h-4`} style={{ width: `${64 - ((index * 17) % 24)}%` }} />
          <span data-life-ghost-bar className={`${ghostBar} mt-3 h-2.5`} style={{ width: `${42 - ((index * 11) % 16)}%` }} />
        </div>
      ))}
    </div>
  );
}
