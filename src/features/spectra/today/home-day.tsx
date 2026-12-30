"use client";

import { cn } from "@/lib/utils";
import { useRootMark } from "@/lib/root-mark";
import Link from "next/link";
import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { spectraBus } from "../events";
import { useClassBook } from "../school/use-class-book";
import { isActiveRunStatus, isAskingRunStatus, useRunTabs } from "../island/run-tabs";
import { daySentence, firstAhead, firstQuestions, greeting, withoutSettled } from "./today-model";
import { TodayBrief } from "./today-brief";
import { useDailyBrief } from "./use-daily-brief";
import { TodayWeek } from "./today-week";
import { WeekReview } from "./week-review";
import { useToday } from "./use-today";
import { useHomeEditing, useHomeView, type HomeSectionId } from "./home-view";
import { useDragReorder } from "@/components/ui/use-drag-reorder";
import { TodayShortcuts } from "./today-shortcuts";
import { TodayThreads } from "./today-threads";
import { TodayWorks } from "./today-works";
import { SchedulesHome } from "../schedules/schedules-home";
import { SetUpWithChat } from "../assistants/beside-chat";
import { useLayoutProfile } from "../shell/layout-profile";
import { HomeSetUp, HomeWorks } from "../work-units/works-sections";
import { inProgress } from "../work-units/work-unit-model";
import { useWorkUnits } from "../work-units/use-work-units";
import { HelpButton } from "../onboarding/page-guide";
import { NewForYou } from "../onboarding/first-run-cards";
import { useSetupScene } from "../onboarding/setup-scene";
import { MorningExample } from "./morning-example";

/*
 * Home's day (docs/product/HOME.md): the greeting, then the sections this
 * person chose in Edit view (home-view.ts), in their order, with the island
 * open at the foot of the screen like a new chat. It has no search box and no
 * composer of its own: everything new starts from the island, and a thread started or opened
 * here takes the page in its place (chat/home-lead). With every section off,
 * Home is the greeting alone with the island come up under it.
 */

/**
 * `mockup` is Home drawn as a picture (the landing page): the brief and the
 * week only, or with the works in progress under them ("works").
 */
export function HomeDay({ mockup = false }: { mockup?: boolean | "works" }) {
  const today = useToday();
  const { now, name, threads, works, agendaFailed, needsSchool } = today;
  const brief = useDailyBrief(today.now);
  // What they told Spectra is done or not theirs stops counting here as well.
  const settled = brief.status === "ready" ? brief.settled : undefined;
  const agenda = useMemo(() => withoutSettled(today.agenda, settled), [settled, today.agenda]);
  const units = useWorkUnits(!mockup || mockup === "works");
  const dated = useMemo(
    () => inProgress(units ?? []).flatMap(({ title, dueDay, dueTime }) => (dueDay ? [{ title, startAt: new Date(`${dueDay}T${dueTime ?? "23:59"}`).getTime() }] : [])),
    [units],
  );
  const tabs = useRunTabs();
  const { moving, asking } = useMemo(() => {
    const active = tabs.filter((tab) => isActiveRunStatus(tab.run.status));
    const waiting = new Set(active.filter((tab) => isAskingRunStatus(tab.run.status)).map((tab) => tab.threadId));
    return { asking: waiting, moving: new Set(active.map((tab) => tab.threadId).filter((id) => !waiting.has(id))) };
  }, [tabs]);
  const book = useClassBook();
  const view = useHomeView();
  const editing = useHomeEditing() && !mockup;
  // While Edit view is open, each section is picked up and dropped where it should go, on the page itself.
  const blocks = useDragReorder({ ids: view.sections.map((section) => section.id), onReorder: view.reorder, disabled: !editing, attribute: "data-home-block" });

  // A new account with no thread yet and no brief to show gets three first questions in the brief's rows (F9).
  const { ownWindow } = useLayoutProfile();
  // While Setup asks when it should be ready, a morning is shown here as one looks (08).
  const { morning } = useSetupScene();
  const firstBrief = useMemo(() => {
    if (!now || threads === undefined || threads === null || threads.length > 0) return null;
    if (brief.status === "ready" || brief.status === "writing") return null;
    const named = book.classes.find((entry) => entry.selected && !entry.archived) ?? book.classes.find((entry) => !entry.archived);
    const suggestions = firstQuestions({ agenda, recentWork: works?.[0] ?? null, className: named?.title ?? null, now });
    const ahead = firstAhead({ agenda, className: named?.title ?? null, now });
    return { status: "ready" as const, day: "first", wakeTime: "", recap: "", ahead, suggestions };
  }, [agenda, book.classes, brief.status, now, threads, works]);

  // Mockup (the landing page) is Spectra's own Home: the brief and the week.
  const shownSection = (id: HomeSectionId) => (mockup ? id === "brief" || id === "week" || (id === "continue" && mockup === "works") : view.shown(id));
  const minimal = !mockup && view.minimal;
  // With one big section or none, it has the page: nothing folds away and the day sits in the middle.
  const roomy = !mockup && (["brief", "week", "works", "threads"] as const).filter((id) => shownSection(id)).length <= 1;
  // The day's suggestions and the week stand side by side, one half each.
  const paired = !needsSchool && shownSection("brief") && shownSection("week") && (firstBrief ?? brief).status === "ready";
  const moved = useMemo(() => {
    const rank = (id: string) => (asking.has(id) ? 2 : moving.has(id) ? 1 : 0);
    return threads ? [...threads].sort((a, b) => rank(b._id) - rank(a._id)).slice(0, 4) : null;
  }, [asking, moving, threads]);

  const sectionOf = (id: HomeSectionId): ReactNode => {
    if (!shownSection(id)) return id === "continue" && !mockup ? <HomeSetUp key={id} /> : null;
    if (needsSchool && (id === "brief" || id === "week")) return null;
    switch (id) {
      case "brief":
        return <TodayBrief key={id} brief={firstBrief ?? brief} agenda={agenda} />;
      case "continue":
        return <HomeWorks key={id} />;
      case "week":
        return now ? <TodayWeek key={id} agenda={agenda} failed={agendaFailed} now={now} roomy={roomy} beside={paired} still={Boolean(mockup)} /> : <div key={id} className="h-[260px]" />;
      case "shortcuts":
        return <TodayShortcuts key={id} shortcuts={view.shortcuts} />;
      case "schedules":
        return <SchedulesHome key={id} />;
      case "works":
        return <TodayWorks key={id} works={works} />;
      case "threads":
        return (
          <section key={id} aria-labelledby="today-threads" className="today-threads">
            <div className="today-section-head">
              <h2 id="today-threads">Threads</h2>
              <button type="button" onClick={() => spectraBus.emit("threads.open", {})} className="today-link">
                All threads
              </button>
            </div>
            <TodayThreads threads={moved} moving={moving} asking={asking} />
          </section>
        );
    }
  };

  if (morning && !mockup) return <MorningExample time={morning} name={name} />;

  // Just the greeting: small, in the middle of the page, with the island come up under it (spectra-today.css).
  if (minimal) return <MinimalHome title={now ? greeting(new Date(now).getHours(), name) : " "} />;

  // Beside the day: what is new, then setup, folded. What needs them lives in
  // the bell and on Connections, not on Home.
  return (
    <div data-mockup={Boolean(mockup) || undefined} data-roomy={roomy || undefined} className={cn("today-frame mx-auto px-4 pt-4 sm:px-6", mockup ? "max-w-[1480px] pb-40" : "pb-6")}>
    <div className="today-page">
      <div
        ref={blocks.containerRef as React.RefObject<HTMLDivElement>}
        data-mockup={Boolean(mockup) || undefined}
        data-editing={editing || undefined}
        className="today flex flex-wrap gap-x-10 gap-y-9"
      >
        <header className="max-w-[760px]">
          <div className="flex items-center gap-3">
            <h1 className="page-greeting">{now ? greeting(new Date(now).getHours(), name) : " "}</h1>
            {mockup ? null : <HelpButton />}
          </div>
          <p className="page-greeting-line mt-1.5 min-h-[1.6em]">{now ? daySentence({ moving: moving.size, asking: asking.size, agenda, works: dated, now }) : ""}</p>
          {/* First run (08) and sync: a slim strip under the greeting, never a column that narrows the day. */}
          {mockup ? null : (
            <div className="today-notices" aria-label="New and setup">
              <NewForYou strip />
              {ownWindow ? null : <SetUpWithChat />}
            </div>
          )}
        </header>

        {needsSchool ? (
          <section aria-labelledby="today-join" className="today-join w-full max-w-[760px]">
            <h2 id="today-join">Join your school to see your week</h2>
            <p className="mt-2 text-ui leading-6 text-[var(--text-secondary)]">
              You are signed in, but not part of a school in Spectra yet. Open the invitation your school sent you. If you do not have one,
              ask a teacher or your school&apos;s Spectra administrator to invite you.
            </p>
            <Link href="/join" prefetch={false} className="today-link mt-4 inline-block">
              Open my invitation
            </Link>
          </section>
        ) : null}

        {/* Sunday's review comes before the day, which it never replaces. */}
        {brief.review && !mockup && !needsSchool && shownSection("brief") ? <WeekReview key={brief.review.week} review={brief.review} /> : null}

        {blocks.order.map((id) => {
          const content = sectionOf(id as HomeSectionId);
          if (!content) return null;
          const label = view.sections.find((section) => section.id === id)?.label ?? id;
          return (
            <div
              key={id}
              className="today-block"
              data-half={(paired && (id === "brief" || id === "week")) || undefined}
              {...(editing
                ? { ...blocks.itemProps(id), "aria-label": `${label}. Drag to move it, or Alt and the arrow keys.`, tabIndex: 0 }
                : { "data-home-block": id })}
              data-dragging={blocks.draggingId === id || undefined}
            >
              {content}
            </div>
          );
        })}
      </div>
    </div>
    </div>
  );
}

/** Room between the greeting and the island under it: the threads standing on the island's edge have their own height in it, whether or not there are any, so the greeting never moves for them. */
const THREAD_TABS = 32;
const GREETING_GAP = THREAD_TABS + 26;

/** Just the greeting, over the island's middle wherever the island is centred (the page or the screen). */
function MinimalHome({ title }: { title: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const heading = ref.current;
    if (!heading) return;
    // The island comes to the middle of the screen; the greeting sits just over where it lands
    // (from the screen's height, not where the island is on its way), and rises as the island grows.
    const place = () => {
      const bar = document.querySelector<HTMLElement>("[data-island-bar]");
      const frame = heading.parentElement;
      if (!bar || !frame) return;
      const island = bar.getBoundingClientRect();
      const page = frame.getBoundingClientRect();
      // Where it stands untranslated: the frame puts it at its foot (spectra-today.css), whatever it is moving through.
      const naturalBottom = page.bottom - (Number.parseFloat(getComputedStyle(frame).paddingBottom) || 0);
      const landedTop = window.innerHeight / 2 - island.height / 2;
      const x = Math.round(island.left + island.width / 2 - (page.left + page.width / 2));
      const y = Math.round(landedTop - GREETING_GAP - naturalBottom);
      heading.style.translate = `${x}px ${y}px`;
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(document.documentElement);
    // The page narrows when something opens beside it, and the island then slides to its new middle.
    if (heading.parentElement) watch.observe(heading.parentElement);
    const bar = document.querySelector("[data-island-bar]");
    if (bar) watch.observe(bar);
    const dock = document.querySelector<HTMLElement>("[data-island-dock]");
    if (dock) watch.observe(dock);
    dock?.addEventListener("transitionend", place);
    return () => {
      watch.disconnect();
      dock?.removeEventListener("transitionend", place);
    };
  }, []);
  useRootMark("home-minimal");
  return (
    <div data-minimal className="today-frame today-frame--minimal">
      <h1 ref={ref} className="page-greeting page-greeting--minimal">
        {title}
      </h1>
    </div>
  );
}
