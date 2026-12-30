"use client";

import * as React from "react";
import { useLifeLanding } from "@/features/spectra/life/use-life";
import { HelpButton } from "@/features/spectra/onboarding/page-guide";
import { NewForYou } from "@/features/spectra/onboarding/first-run-cards";
import { cn } from "@/lib/utils";
import { AdaptiveBar, type BarCommand, type CollapseStep } from "./adaptive-bar";

/**
 * The header line (SHELL.md, "Page anatomy"): the page's title on the left,
 * set large in the display serif on top-level pages the way Home greets
 * (spectra-desk.css, "A page's greeting"), and its AdaptiveBar on the right.
 * One line: the bar folds by its authored plan and the title truncates. Only
 * what stands beside the bar goes under the title where the page is narrow (a
 * phone, or beside an open artifact), so the page keeps its whole name.
 *
 * Reached from the rail, a card or a creation, the header grows out of what
 * was pressed: its dots flow across the field into the title and the line
 * under it (LIFE.md, Go to a page).
 */
export function PageHeader({
  title,
  lead,
  level = "top",
  commands = [],
  plan,
  barLabel,
  accessory,
  description,
  className,
  lifeKey,
}: {
  title: React.ReactNode;
  /** Before the title: a back control, or a breadcrumb that folds a navigation column. */
  lead?: React.ReactNode;
  /**
   * `top` pages title large in the display serif; a `place` inside one (a
   * workspace, a folder) in the same serif a size down; nested pages and
   * sub-views in the UI face.
   */
  level?: "top" | "place" | "nested";
  commands?: readonly BarCommand[];
  plan?: readonly CollapseStep[];
  /** The toolbar's accessible name, e.g. "School commands". */
  barLabel?: string;
  /** Persistent content beside the adaptive toolbar. */
  accessory?: React.ReactNode;
  /** One quiet sentence under the line, only when the page needs it. */
  description?: React.ReactNode;
  className?: string;
  /** What the header is the header of, when the title is not a plain string: a new key lands again. */
  lifeKey?: string;
}) {
  const ref = React.useRef<HTMLElement>(null);
  useLifeLanding(ref, lifeKey ?? (typeof title === "string" ? title : barLabel ?? "page"));
  return (
    <header ref={ref} className={cn("@container/head min-w-0", className)}>
      <div className={cn("flex min-h-10 min-w-0 items-center gap-3 phone:flex-wrap phone:gap-y-1", accessory && "@max-xl/head:flex-wrap @max-xl/head:gap-y-1")}>
        {lead ? <div className="flex min-w-0 shrink items-center gap-1">{lead}</div> : null}
        <h1
          data-panel-title
          className={cn(
            "min-w-0 shrink truncate text-[var(--text-primary)]",
            level === "top"
              ? "page-greeting pb-1"
              : level === "place"
                ? "page-greeting page-greeting--place pb-0.5"
                : "text-title font-semibold leading-tight",
          )}
        >
          {title}
        </h1>
        {/* The page's help, beside a top-level title (08, "The help panel"). */}
        {level === "top" ? <HelpButton /> : null}
        {commands.length ? (
          <AdaptiveBar commands={commands} plan={plan} label={barLabel ?? "Page commands"} className="min-w-12" />
        ) : null}
        {accessory ? <div className={cn("shrink-0 phone:ml-0 phone:basis-full", !commands.length && "ml-auto")}>{accessory}</div> : null}
      </div>
      {description ? (
        <p className={level !== "nested" ? "page-greeting-line mt-2" : "mt-1.5 max-w-2xl text-caption leading-5 text-[var(--text-secondary)]"}>{description}</p>
      ) : null}
      {level === "top" ? <NewForYou compact /> : null}
    </header>
  );
}

/**
 * A page's scrolling body: the page gutters, and room under the content to
 * scroll clear of the island (about 88 px, or the island's own band).
 */
export const PageBody = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & {
    width?: "full" | "reading";
    /** The App Map section the body is, when the page is one section (data-spectra-section). */
    section?: string;
  }
>(
  function PageBody({ className, width = "full", section, ...props }, ref) {
    return (
      <div
        ref={ref}
        {...(section ? { "data-spectra-section": section } : {})}
        className={cn(
          "spectra-page-scroll w-full px-4 pt-5 sm:px-6 lg:px-8 page-title-lane",
          width === "reading" && "mx-auto max-w-4xl",
          className,
        )}
        {...props}
      />
    );
  },
);

/**
 * One part of a page, as the App Map names it (data-spectra-section): the AI's
 * performer moves to it when the control it wants is folded away.
 */
export const Section = React.forwardRef<HTMLElement, React.HTMLAttributes<HTMLElement> & { section: string }>(function Section(
  { section, ...props },
  ref,
) {
  return <section ref={ref} data-spectra-section={section} {...props} />;
});
