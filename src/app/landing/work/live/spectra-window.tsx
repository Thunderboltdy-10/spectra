"use client";

import dynamic from "next/dynamic";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { WorkFrame } from "@/features/spectra/work-units/work-page";
import { showOverview } from "@/features/spectra/work-units/open-work";
import { AppWindow } from "../../kit/app-window";
import { LandingIsland, useLandingEngine } from "../../kit/landing-island";
import { TODAY } from "../../world/story";
import type { Subject } from "../film/subjects";
import { AgentsPage } from "./agents-page";
import { unitId, type Desk } from "./desk";
import { useNow, type Playhead } from "./playhead";
import { BoardStudio, DraftStudio, SheetStudio } from "./studios";
import { BOARD_ROOM } from "./works";

/*
 * Spectra, open on the assignment: the app's own work page, editors, calendar,
 * agents and island in one window. The scroll decides which of them is shown;
 * what has been opened stays open under the next, as in the app.
 */

const CalendarApplication = dynamic(() => import("@/features/spectra/calendar/ui/calendar-application").then((module) => module.CalendarApplication), { ssr: false });

const noop = () => undefined;
const RAIL = { work: "library", calendar: "calendar", agents: "agents" } as const;

/** Editors are the heaviest things here: they come one after another once the page is at rest. */
function useOpened(ready: boolean) {
  const [opened, setOpened] = useState(0);
  useEffect(() => {
    if (!ready || opened >= 5) return;
    const timer = window.setTimeout(() => setOpened((was) => was + 1), opened ? 700 : 300);
    return () => window.clearTimeout(timer);
  }, [ready, opened]);
  return opened;
}

/** Puts the question in the island's own field, without taking the reader's focus. */
function useAsked(head: Playhead, text: string) {
  const asked = useNow(head, (now) => now.asked);
  useEffect(() => {
    // Folded into its icon, as it rests everywhere: pressed, it opens its field.
    if (asked > 0) document.querySelector<HTMLElement>(".wk-island-room [data-island-home]")?.click();
    const field = document.querySelector<HTMLTextAreaElement>(".wk-island-room [data-island-composer] textarea, .wk-island-room textarea");
    if (!field) return;
    const next = text.slice(0, asked);
    if (field.value === next) return;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, next);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }, [asked, text]);
}

function IslandRoom({ head, text }: { head: Playhead; text: string }) {
  const engine = useLandingEngine(noop);
  const shown = useNow(head, (now) => now.page === "work" && (now.tab === "draft" ? now.draft < 0.02 : false) && !now.remarks);
  useAsked(head, text);
  return (
    <div className="wk-island-room" data-shown={shown || undefined}>
      <LandingIsland engine={engine} />
    </div>
  );
}

function Week({ desk, name, subject, head }: { desk: Desk; name: string; subject: Subject; head: Playhead }) {
  const planned = useNow(head, (now) => now.planned);
  useEffect(() => {
    const { due } = desk.calendarOf(subject);
    desk.world.place(due);
    return () => desk.world.unplace(due.id);
  }, [desk, subject, name]);
  useEffect(() => {
    const { plan } = desk.calendarOf(subject);
    for (const item of plan.slice(0, planned)) desk.world.place(item);
    const gone = plan.slice(planned).map((item) => item.id);
    if (gone.length) desk.world.unplace(...gone);
  }, [desk, subject, planned]);
  useEffect(() => () => desk.world.unplace(...desk.calendarOf(subject).plan.map((item) => item.id)), [desk, subject]);
  // Opened on the hours after school, where the time for it is.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer = 0;
    const settle = () => {
      const grid = ref.current?.querySelector<HTMLElement>(".spectra-calendar-scroll");
      if (grid) grid.scrollTop = Math.max(12.4 * 60, 18.6 * 60 - grid.clientHeight);
      if (!grid || grid.scrollTop < 60) timer = window.setTimeout(settle, 200);
    };
    settle();
    return () => window.clearTimeout(timer);
  }, []);
  return <div ref={ref} className="h-full"><CalendarApplication startAt={TODAY} still /></div>;
}

export function SpectraWindow({ desk, name, subject, head, ready, zoom, rail, width }: { desk: Desk; name: string; subject: Subject; head: Playhead; ready: boolean; zoom: number; rail: "slim" | "none"; width: number }) {
  const page = useNow(head, (now) => now.page);
  const tab = useNow(head, (now) => now.tab);
  const opened = useOpened(ready);
  const { works, takes } = desk.stories[subject.id];
  const id = unitId(subject.id);
  const overview = tab === "overview";
  // The work's own page or one of its artifacts: the app keeps which in its store.
  useLayoutEffect(() => showOverview(id, overview), [id, overview]);
  // Back on the work's page after all of it, there is something else to do.
  const later = useNow(head, (now) => now.tab === "overview" && now.word > 0);
  useLayoutEffect(() => desk.carryOn(later), [desk, later]);
  const open = overview ? [] : [works[tab]._id];
  return (
    <AppWindow at={RAIL[page]} rail={rail} label={`${subject.work}, open in Spectra`} className="wk-app">
      <div className="wk-app-pages">
        <div className="wk-app-page" data-shown={page === "work" || undefined}>
          <WorkFrame key={id} unitId={id} open={open} lead={null} onTitle={noop} onGone={noop} onShow={noop} onBeside={noop} onPutAway={noop}>
            {opened >= 1 ? <DraftStudio key={`${id}-draft`} work={works.draft} takes={takes.draft} head={head} zoom={zoom} subject={subject} pane={width > 860} /> : null}
            {opened >= 2 ? <BoardStudio key={`${id}-board`} work={works.board} takes={takes.board} room={desk.narrow ? BOARD_ROOM.narrow : BOARD_ROOM.wide} head={head} zoom={Math.min(1, zoom)} /> : null}
            {opened >= 3 ? <SheetStudio key={`${id}-sheet`} work={works.sheet} takes={takes.sheet} head={head} zoom={Math.min(1, zoom, desk.narrow ? 1 : (width - (rail === "none" ? 20 : 220)) / 1000)} /> : null}
          </WorkFrame>
        </div>
        <div className="wk-app-page wk-calendar" data-shown={page === "calendar" || undefined}>
          {opened >= 4 ? <Week desk={desk} name={name} subject={subject} head={head} /> : null}
        </div>
        <div className="wk-app-page" data-shown={page === "agents" || undefined}>
          <AgentsPage subject={subject} head={head} />
        </div>
        {opened >= 1 ? <IslandRoom head={head} text={subject.ask} /> : null}
      </div>
    </AppWindow>
  );
}
