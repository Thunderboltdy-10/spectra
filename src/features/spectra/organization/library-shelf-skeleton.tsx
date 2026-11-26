import { cn } from "@/lib/utils";

const bar = "block animate-pulse rounded-full bg-[var(--bg-tertiary)]";

/**
 * The shelf on its way, in the shelf's own grid: notes where the notes will
 * be and places down the side, so each ghost's lines flow into the card that
 * takes its place.
 */
export function LibraryShelfSkeleton() {
  return (
    <div className="library-shelf" role="status" aria-label="Opening the Library">
      <div className="min-w-0">
        <span data-life-ghost-bar className={cn(bar, "mb-[18px] h-4 w-20")} />
        <ul className="library-notes">
          {[78, 64, 70, 58].map((width, index) => (
            <li key={index} data-life-ghost className="library-note-ghost">
              <span data-life-ghost-bar className={cn(bar, "h-4")} style={{ width: `${width - 24}%` }} />
              <span data-life-ghost-bar className={cn(bar, "mt-3 h-2.5")} style={{ width: "94%" }} />
              <span data-life-ghost-bar className={cn(bar, "h-2.5")} style={{ width: `${width + 12}%` }} />
              <span data-life-ghost-bar className={cn(bar, "h-2.5")} style={{ width: `${width - 10}%` }} />
            </li>
          ))}
        </ul>
      </div>
      <aside className="library-shelf-side">
        <span data-life-ghost-bar className={cn(bar, "mb-[16px] h-3.5 w-28")} />
        <div data-life-ghost className="school-tiles school-tiles--narrow">
          {Array.from({ length: 6 }, (_, index) => (
            <span key={index} data-life-ghost-bar className="block h-10 animate-pulse rounded-l-chip rounded-r-[var(--radius-lg)] bg-[var(--bg-secondary)]" />
          ))}
        </div>
      </aside>
    </div>
  );
}
