import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { PageBody, PageHeader } from "./page-header";
import { Skeleton } from "./skeleton";

/*
 * A page on its way, laid out as it will stand. The Library's shelf set the
 * standard: every ghost sits where the real thing goes, so its dots settle
 * into lines and the lines flow into what arrives (LIFE.md, "Load"). Each
 * shape here is the skeleton of one thing the app shows, in that thing's own
 * classes; a page's skeleton is made of them, and is used both while the
 * route loads (`loading.tsx`) and while its first reading does, so nothing
 * moves between the two.
 */

const line = "rounded-full bg-[var(--bg-tertiary)]";

/** Ragged widths that never look like a pattern. */
const ragged = (index: number, from: number, spread: number) => `${from - ((index * 17) % spread)}%`;

/** A section's heading, with its content under it. */
export function SectionSkeleton({ children, width = "w-40", className }: { children: ReactNode; width?: string; className?: string }) {
  return (
    <section className={className}>
      <div data-life-ghost className="mb-4">
        <Skeleton bar className={cn("h-5", width, line)} />
      </div>
      {children}
    </section>
  );
}

/** The sheet of large counts over the admin and analytics pages. */
export function TallySkeleton({ count = 6, label }: { count?: number; label?: string }) {
  return (
    <div data-life-ghost role={label ? "status" : undefined} aria-label={label} className="admin-sheet">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="admin-tally">
          <Skeleton bar className={cn("h-3", line)} style={{ width: ragged(index, 62, 22) }} />
          <Skeleton bar className="my-1 h-8 w-16" />
          <Skeleton bar className={cn("h-3", line)} style={{ width: ragged(index, 82, 26) }} />
        </div>
      ))}
    </div>
  );
}

/** Ruled lines: a name, a line about it, something said at the end. */
export function LedgerSkeleton({ rows = 5, face = false, label, className }: { rows?: number; face?: boolean; label?: string; className?: string }) {
  return (
    <div data-life-ghost role={label ? "status" : undefined} aria-label={label} className={className}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="admin-line">
          {face ? <Skeleton bar className="size-8 shrink-0 rounded-full" /> : null}
          <span className="admin-line-main gap-2">
            <Skeleton bar className={cn("h-3.5", line)} style={{ width: ragged(index, 38, 16) }} />
            <Skeleton bar className={cn("h-2.5", line)} style={{ width: ragged(index, 54, 22) }} />
          </span>
          <Skeleton bar className={cn("h-3 w-16 shrink-0", line)} />
        </div>
      ))}
    </div>
  );
}

/** A chart by day: its columns standing on their line. */
export function ChartSkeleton({ className }: { className?: string }) {
  return (
    <div data-life-ghost aria-hidden className={cn("flex h-44 items-end gap-2", className)}>
      {[34, 52, 28, 70, 46, 88, 60, 38, 74, 50, 64, 42].map((height, index) => (
        <Skeleton bar key={index} className="min-w-0 flex-1 rounded-t-chip rounded-b-none" style={{ height: `${height}%` }} />
      ))}
    </div>
  );
}

/** Agents: books standing in their grid. */
export function AgentCardsSkeleton({ count = 6, label = "Loading agents" }: { count?: number; label?: string }) {
  return (
    <div role="status" aria-label={label}>
      <div data-life-ghost className="mb-4 mt-8">
        <Skeleton bar className={cn("h-5 w-44", line)} />
        <Skeleton bar className={cn("mt-3 h-3 w-[min(460px,80%)]", line)} />
      </div>
      <div className="agent-starters">
        {Array.from({ length: count }, (_, index) => (
          <div key={index} data-life-ghost className="min-h-[132px] rounded-l-chip rounded-r-surface bg-[var(--card-paper,var(--bg-elevated))] p-5 shadow-card">
            <Skeleton bar className={cn("h-4", line)} style={{ width: ragged(index, 58, 20) }} />
            <Skeleton bar className={cn("mt-4 h-2.5", line)} style={{ width: ragged(index, 92, 12) }} />
            <Skeleton bar className={cn("mt-2.5 h-2.5", line)} style={{ width: ragged(index, 66, 24) }} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Settings: their groups, each with its name beside its rows. */
export function SettingsSkeleton({ groups = 2, label = "Opening settings" }: { groups?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="@container/settings space-y-10">
      {Array.from({ length: groups }, (_, group) => (
        <section key={group} data-life-ghost className="grid gap-5 @min-[860px]/settings:grid-cols-[220px_minmax(0,1fr)] @min-[860px]/settings:gap-10">
          <div className="pt-2">
            <Skeleton bar className={cn("h-5 w-32", line)} />
            <Skeleton bar className={cn("mt-3 h-2.5 w-44", line)} />
          </div>
          <div>
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="flex min-h-[68px] items-center gap-4 px-4 py-3">
                <span className="min-w-0 flex-1 space-y-2">
                  <Skeleton bar className={cn("h-3.5", line)} style={{ width: ragged(index + group, 42, 18) }} />
                  <Skeleton bar className={cn("h-2.5", line)} style={{ width: ragged(index + group, 72, 26) }} />
                </span>
                <Skeleton bar className="h-5 w-9 shrink-0 rounded-full" />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Devices: what is happening in a sentence, the drawing of it, then the computers. */
export function DevicesSkeleton({ label = "Opening devices" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="pt-2">
      <div data-life-ghost className="max-w-xl">
        <Skeleton bar className={cn("h-6 w-4/5", line)} />
        <Skeleton bar className={cn("mt-3 h-6 w-1/2", line)} />
      </div>
      <div data-life-ghost aria-hidden className="mx-auto flex h-64 max-w-md flex-col items-center justify-between py-6">
        <span className="flex w-full justify-around">
          <Skeleton bar className={cn("h-4 w-32", line)} />
          <Skeleton bar className={cn("h-4 w-32", line)} />
        </span>
        <Skeleton bar className="size-12 rounded-card" />
      </div>
      <SectionSkeleton className="mt-6">
        <LedgerSkeleton rows={4} />
      </SectionSkeleton>
    </div>
  );
}

/** The admin consoles: counts, then what is in them. */
export function AdminSkeleton({ label, tallies = 4 }: { label: string; tallies?: number }) {
  return (
    <div role="status" aria-label={label} className="admin-page mt-6">
      <TallySkeleton count={tallies} />
      <SectionSkeleton>
        <LedgerSkeleton rows={6} />
      </SectionSkeleton>
    </div>
  );
}

export function AnalyticsSkeleton({ label = "Loading your analytics" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-11">
      <div data-life-ghost className="max-w-2xl">
        <Skeleton bar className={cn("h-7 w-full", line)} />
        <Skeleton bar className={cn("mt-3 h-7 w-3/5", line)} />
      </div>
      <TallySkeleton count={6} />
      <SectionSkeleton>
        <ChartSkeleton />
      </SectionSkeleton>
      <SectionSkeleton>
        <LedgerSkeleton rows={4} />
      </SectionSkeleton>
    </div>
  );
}

/** One page of a work, for whoever only reads it. */
export function ReadingSkeleton({ label, className }: { label: string; className?: string }) {
  return (
    <div role="status" aria-label={label} data-life-ghost className={cn("mx-auto w-full max-w-[760px] px-6 py-8", className)}>
      <Skeleton bar className={cn("h-7 w-3/5", line)} />
      <Skeleton bar className={cn("mt-4 h-3 w-32", line)} />
      {Array.from({ length: 10 }, (_, index) => (
        <Skeleton bar key={index} className={cn("h-3.5", line, index % 4 === 0 ? "mt-8" : "mt-3")} style={{ width: ragged(index, 98, 30) }} />
      ))}
    </div>
  );
}

/** A whole page: its real title, and the skeleton of what goes under it. */
export function PageSkeleton({ title, description, lead = false, children }: { title: string; description?: string; lead?: boolean; children: ReactNode }) {
  return (
    <main className="spectra-wave-y relative isolate h-full min-h-0 flex-1 overflow-hidden" aria-busy="true" data-spectra-app-surface="true">
      <PageBody>
        <PageHeader title={title} description={description} />
        {lead ? (
          <div data-life-ghost className="mt-3">
            <Skeleton bar className={cn("h-3.5 w-[min(420px,70%)]", line)} />
          </div>
        ) : null}
        {children}
      </PageBody>
    </main>
  );
}
