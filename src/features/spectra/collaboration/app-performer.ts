"use client";

import { objectSelector, sectionSelector, spectraTargetSelector } from "@/components/ui/spectra-targets";
import { toast } from "@/components/ui/toast";
import { followPage, placedAction } from "../app-map";
import { spectraBus } from "../events";
import { getSpectraMotionSnapshot } from "../motion/motion-level";
import { touchOnScreen, visibleBox } from "./ai-touch";
import { appSurfaceFromPathname } from "./app-choreography";
import { presentAppControl } from "./app-choreography-host";
import { isFollowingAi } from "./follow-ai";

/*
 * The one performer for Spectra's own pages (07, "One generic performer").
 * When a run changes something on a page, the App Map says where: the page,
 * the section, the control (`data-spectra-target`) and the object row
 * (`data-spectra-object`), all put there by the kit.
 *
 * - On that page: Spectra's spark goes to the row or control and works it for
 *   one step (at most 600 ms). Off screen, it goes to the section, with a
 *   caption saying what changed.
 * - Elsewhere: never navigates. A chip says "Spectra is working in <Page>",
 *   and Show goes there.
 * - Reduced motion: a highlight where it happens and a caption, no travel.
 * - Many changes at once read as one caption ("12 changes in Library").
 *
 * It never blocks: the command already ran through the normal dispatcher on
 * the server; this only shows it. Following Spectra moves the page itself,
 * so the performer stands aside while the person follows.
 */

export const PERFORM_STEP_MS = 600;
const BATCH_MS = 2_000;

export type AppPerformance = {
  /** The run doing it. */
  actorId?: string;
  /** The follow destination it happens on: library, calendar, settings. */
  route: string;
  /** The object or section it acts on, by id. */
  target?: string;
  /** The App Map command it ran: its placement says which control and section. */
  command?: string;
  /** What happened, in a few words. */
  note: string;
};

type Batch = { count: number; note: string; until: number };
const batches = new Map<string, Batch>();

function onPage(route: string) {
  return appSurfaceFromPathname(window.location.pathname, window.location.search) === route;
}

function shown(selector: string) {
  for (const element of document.querySelectorAll<HTMLElement>(selector)) if (visibleBox(element)) return element;
  return null;
}

/** One caption per run and page: a burst of changes reads as one line. */
function caption(performance: AppPerformance, pageTitle: string) {
  const key = `${performance.actorId ?? "spectra"}:${performance.route}`;
  const now = Date.now();
  const batch = batches.get(key);
  const next: Batch = batch && batch.until > now ? { count: batch.count + 1, note: performance.note, until: now + BATCH_MS } : { count: 1, note: performance.note, until: now + BATCH_MS };
  batches.set(key, next);
  toast(next.count > 1 ? `${next.count} changes in ${pageTitle}` : next.note, { id: `ai-caption:${key}`, duration: 2_400 });
}

/** The spark works one element for one step, then goes home. */
function work(performance: AppPerformance, element: HTMLElement) {
  const release = presentAppControl(performance.actorId ?? "spectra", `perform:${performance.route}:${performance.target ?? performance.command ?? ""}`, element);
  window.setTimeout(release, PERFORM_STEP_MS);
}

export function performOnPage(performance: AppPerformance): void {
  if (typeof window === "undefined" || isFollowingAi()) return;
  const page = followPage(performance.route);
  if (!page) return;
  if (!onPage(performance.route)) {
    toast(`Spectra is working in ${page.title}`, {
      id: `ai-working:${performance.actorId ?? "spectra"}:${performance.route}`,
      description: performance.note,
      duration: 6_000,
      action: {
        label: "Show",
        onClick: () => {
          void spectraBus.command("navigation.show", {
            route: performance.route,
            intent: "explicit",
            ...(performance.target ? { target: performance.target } : {}),
          });
        },
      },
    });
    return;
  }
  const placed = performance.command ? placedAction(performance.command) : undefined;
  const target =
    (performance.target ? shown(`${objectSelector(performance.target)}, ${spectraTargetSelector(performance.target)}`) : null) ??
    (performance.command ? shown(spectraTargetSelector(performance.command)) : null);
  const motion = getSpectraMotionSnapshot();
  if (target) {
    if (motion.reduced || motion.disabled) {
      if (performance.target) touchOnScreen(performance.target);
      caption(performance, page.title);
      return;
    }
    work(performance, target);
    // A burst still gets its one line; a single change shows where it happened.
    const key = `${performance.actorId ?? "spectra"}:${performance.route}`;
    if ((batches.get(key)?.until ?? 0) > Date.now()) caption(performance, page.title);
    else batches.set(key, { count: 1, note: performance.note, until: Date.now() + BATCH_MS });
    return;
  }
  // Not on screen (a folded section, a long list): the section, and a caption.
  const section = placed?.action.section ? shown(sectionSelector(placed.action.section)) : null;
  if (section && !motion.reduced && !motion.disabled) work(performance, section);
  caption(performance, page.title);
}

/** Forget batches; tests only. */
export function __resetAppPerformer() {
  batches.clear();
}
