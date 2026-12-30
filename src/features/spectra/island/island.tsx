"use client";

import { useIslandMarks } from "@/components/ui/island-marks";
import { IslandSeal } from "./island-seal";
import { doingNow, workingLine } from "./working-line";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { layerRoot } from "@/components/ui/layer-root";
import { Icon, type IconName } from "@/components/icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { SpectraRunPointer } from "../ai/use-spectra-run";
import { postSpectra, type SpectraThread } from "../data/api";
import { spectraBus, type ThreadScope } from "../events";
import type { LightColour } from "../life/engine";
import { life, rectOf } from "../life/life";
import type { PrismStatus } from "../life/prism";
import { STATUS_COLOURS } from "../life/prism";
import { figureOf } from "../life/figure-dom";
import { markArrival } from "../life/use-life";
import { refreshComposerBands, registerComposerBand } from "../components/composer-safe-area";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { calendarTouchHref, isCalendarTouch } from "../calendar/domain/touch";
import { useSpectraMotion } from "../motion";
import { useSpectraPreferences } from "../settings/preference-store";
import { useTreeActions } from "../organization/tree-client";
import { useConvex } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { openThreadFrom } from "./open-thread";
import { useOverTab } from "./over-tab";
import { IslandComposer, type ComposerHandle, type ComposerSend } from "./composer";
import { useQuietIslandEngine } from "./engine";
import { useIslandBeginning } from "./begins";
import { continueWork } from "../work-units/open-work";
import { forgetThread, placeThread, useArrangement } from "./arrange";
import { arrangeTabs, dropTab, isPendingTab, islandFront, islandStatus, pendingRunTab, statusLight, stepTab, type IslandFront, type IslandSide, type IslandTab } from "./island-model";
import { IslandRail, RAIL_DONE, RailGhost, useRailSeat, type RailHandlers } from "./island-rail";
import { boxOf, morphShape } from "./shape-morph";
import { WatchPill } from "../components/watch-button";
import { whenShown } from "../hand/play";
import { NOTICE_COLOUR } from "./notice";
import { AnsweredCard, QuestionCard } from "./question-card";
import { forgetAnswered, noteAnswered, useAnsweredNotes } from "../ai/answered-inputs";
import { putAsideKey, usePutAside } from "./put-aside";
import { answerQuestion, pendingQuestions, questionAnswerLabel, onlyOnIcon, sortQuestions, stillOpen, type QuestionAnswer, type PendingQuestion } from "./questions";
import { refreshRunTabs, useRunTabs } from "./run-tabs";
import { markRunsSeen, settleFirstVisit, useSeenRuns } from "./seen";
import type { IslandRest } from "./island-menu";
import { countIslandSend, islandSends, TIP_AFTER } from "./sends";
import { ThreadSwitcher } from "./thread-switcher";
import { ThreadView } from "./thread-view";
import { IslandLap, IslandLight, useIslandWriting, type IslandLightLevel } from "./island-light";
import { cardInUse, homeOf, stayMs, useCardLife } from "./card-life";
import { cardGoes } from "./card-light";
import { ReplyPeek, peekLine } from "./reply-peek";
import { useIslandRestsHidden } from "./phone-rest";
import { usePhone, useScene } from "../shell/phone";
import { runTabCard } from "./run-tabs";
import { useFlip, useTabDrag } from "./use-tab-drag";
import { isHomePath, threadHref } from "../chat/home-routes";
import { usePathname } from "next/navigation";
import { reach } from "../onboarding/first-run";
import { setupScene, useSetupScene } from "../onboarding/setup-scene";


/*
 * The island (docs/design/ISLAND.md): where the user talks to Spectra, on
 * every page. It is the field to write in, always there to type into; its
 * threads stand on its top edge as the rail of folder tabs. Hovering a tab
 * shows its thread over the island; pressing it keeps the thread open and
 * turns the field to it, so a reply is just typed.
 */

type Shape = "composer";
type ReplyTo = { runId: string; threadId: string; title: string } | "new" | null;

/** Leaving the island: it settles back quickly, so it never lingers over the page. */
const ANSWERED_NOTE_MS = 1200;
const CLOSE_DELAY = 220;
/** A tab under the hand shows its thread almost at once; this only lets a hand pass over it. */
const VIEW_DELAY = 110;
/** Moving from one open card's tab to the next. */
const VIEW_SWITCH_DELAY = 50;
/** A card only shown on hover goes this soon after the hand leaves its tab and the card. */
const PEEK_CLOSE_DELAY = 140;
/** After a press elsewhere on the island (new thread, stop, send), tabs under the hand stay quiet this long. */
const PRESS_QUIET_MS = 900;
const ARRIVAL_MS = 1600;

const PLACEHOLDER_TITLE = 36;

/** A title for one line: cut on a word boundary, ending in one ellipsis and nothing after it. */
export function shortTitle(title: string) {
  const clean = title.replace(/\s+/g, " ").trim().replace(/(?:…|\.{3})$/, "");
  if (clean.length <= PLACEHOLDER_TITLE) return clean;
  const cut = clean.slice(0, PLACEHOLDER_TITLE + 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 0 ? cut.slice(0, space) : cut.slice(0, PLACEHOLDER_TITLE)).replace(/[\s,.;:–—-]+$/, "")}…`;
}

/** The island's own centre line: the middle of the stage, between the rail and the Side. */
function stageCentre() {
  const root = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-island-root]");
  if (!root) return typeof window === "undefined" ? 0 : window.innerWidth / 2;
  const r = root.getBoundingClientRect();
  return r.left + r.width / 2;
}

/** Half the stage's width. */
function stageHalf() {
  const root = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-island-root]");
  return root ? root.getBoundingClientRect().width / 2 : window.innerWidth / 2;
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const within = (promise: Promise<unknown>, ms: number) => Promise.race([promise, new Promise((resolve) => window.setTimeout(resolve, ms))]);

function menuOpen() {
  return Boolean(document.querySelector("[role='menu'][data-state='open'], [role='listbox'][data-state='open'], [data-island-menu][data-state='open']"));
}

/** The page's own dialog or menu is up. What stands over the island itself is no such thing: a card waits behind it. */
function pageCovers() {
  return Boolean(document.querySelector("[role='dialog']:not([data-island-thread], [data-island-menu], [data-island-question]), [role='alertdialog'], [role='menu'][data-state='open'], [role='listbox'][data-state='open']"));
}

export function Island() {
  // Not redrawn for each word of an answer: what shows those words reads them itself.
  const slot = useQuietIslandEngine();
  const engine = slot?.engine ?? null;
  const islandMarks = useIslandMarks();
  const router = useSpectraRouter();
  const { preferences, update } = useSpectraPreferences();
  const motion = useSpectraMotion();

  const live = engine?.liveExchange ?? null;
  const demand = live && (live.status === "starting" || live.status === "streaming") ? `island:${live.runId ?? live.threadId ?? "new"}:${live.status}` : null;
  const serverTabs = useRunTabs({ demand });
  // A sent message has its tab at once; the server's takes its place when it arrives.
  const tabs = useMemo(() => {
    if (!live || (live.status !== "starting" && live.status !== "streaming")) return serverTabs;
    // The server can list the run before its own answer has said which one it is.
    const here = (tab: (typeof serverTabs)[number]) =>
      live.runId
        ? tab.runId === live.runId
        : (live.threadId ? tab.threadId === live.threadId : tab.run.createdAt >= live.startedAt - 3_000) && ["queued", "running"].includes(tab.run.status) && tab.run.createdAt >= live.startedAt - 3_000;
    if (serverTabs.some(here)) return serverTabs;
    const pending = pendingRunTab(live);
    // Going on in a thread there is already: its tab keeps its name.
    const same = live.threadId ? serverTabs.find((tab) => tab.threadId === live.threadId) : undefined;
    return [...serverTabs, same ? { ...pending, thread: same.thread } : pending];
  }, [live, serverTabs]);
  const liveRunId = live?.runId;
  useEffect(() => {
    if (liveRunId) void refreshRunTabs(true);
  }, [liveRunId]);
  const [seen, markRunSeen] = useSeenRuns();
  const arrangement = useArrangement();

  const [hidden, setHidden] = useState(false);
  const phoneRest = useIslandRestsHidden();
  const phone = usePhone();
  const scene = useScene();
  // Home is where a new chat starts, and everything in Code is said to it: the field stays open there whatever the island's rest elsewhere.
  const path = usePathname() ?? "";
  const atHome = isHomePath(path);
  const staysOpen = atHome || path === "/code";
  // A thread filling a phone keeps the field up as its reply bar.
  const replying = phone && scene === "thread";
  // In Setup it rests as it is being shown to, and its threads never leave it (onboarding/setup-scene.ts).
  const setup = useSetupScene();
  const wake = setup.on && setup.stage ? setup.wake ?? preferences.ai.islandWake : staysOpen || replying ? "prism" : preferences.ai.islandWake;
  const restShape: Shape | null = hidden || phoneRest || wake !== "prism" ? null : "composer";
  // Folded into Spectra's icon, as it always is on a phone: the bar unrolls out of it and back (island-seal.tsx).
  // An island out of sight leaves the icon standing while a question waits on it.
  const [heldBack, setHeldBack] = useState(false);
  const sealed = phoneRest || (wake === "icon" && !hidden) || (restShape === null && heldBack);
  const sealRef = useRef<HTMLButtonElement>(null);
  const restRef = useRef(restShape);
  restRef.current = restShape;

  const [target, setTarget] = useState<Shape | null>(restShape);
  const [shown, setShown] = useState<Shape | null>(restShape);
  const targetRef = useRef(target);
  const shownRef = useRef(shown);
  const generation = useRef(0);

  const frameRef = useRef<HTMLDivElement>(null);
  const bandRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<ComposerHandle>(null);
  const questionRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const replyPeekRef = useRef<HTMLDivElement>(null);
  /** Where the thread card grows from when it opens out of the reply peek rather than its tab. */
  const growFrom = useRef<ReturnType<typeof boxOf>>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const dividerRef = useRef<HTMLSpanElement>(null);
  const dragActive = useRef(false);
  const arrivingUntil = useRef(0);
  const closeTimer = useRef(0);
  const viewTimer = useRef(0);
  const peekTimer = useRef(0);
  const quietUntil = useRef(0);
  const pointerInside = useRef(false);
  // A rest picked on the island itself applies at once; folded under the pointer, it waits for that pointer to go.
  const restChosen = useRef(false);
  const heldAtRest = useRef(false);
  const focusOnShow = useRef(false);

  // The island as the field sees it: its outline for light to leave from, Spectra's mark to take things in.
  const islandFigure = useCallback(() => {
    const element = (shownRef.current ? null : sealRef.current) ?? composerRef.current?.element();
    return element ? figureOf(element) : null;
  }, []);
  const islandHome = useCallback(() => {
    const element = (shownRef.current ? null : sealRef.current) ?? composerRef.current?.element();
    const mark = element?.querySelector("[data-agent-switch]") ?? element;
    return mark ? rectOf(mark) : null;
  }, []);

  /** Messages sent from here on this device, as far as the tip about the menu needs (sends.ts). */
  const [sends, setSends] = useState(0);
  useEffect(() => setSends(islandSends()), []);

  // The hand is on the island (or the keyboard in it, or a thread just arrived): the rail stands up.
  const [reaching, setReaching] = useState(false);
  // The thread the composer writes into when the user picked it on the rail; otherwise the page's.
  const [replyTo, setReplyTo] = useState<ReplyTo>(null);

  // Sides hold still while the user is looking at the rail.
  const held = useRef<Map<string, IslandSide> | null>(null);
  // `held` is a ref; reaching for the island is what takes or releases it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const arranged = useMemo(() => arrangeTabs(tabs, { seen, held: held.current ?? undefined, arrangement }), [tabs, seen, reaching, arrangement]);
  const allTabs = useMemo(() => [...arranged.play, ...arranged.done], [arranged]);
  const { play, done } = arranged;
  const arrangedRef = useRef(allTabs);
  arrangedRef.current = allTabs;
  /** Looking at a thread while it works is not reading its answer: what it says in the end is still new. */
  const markSeen = useCallback(
    (runId: string, { leaving = false } = {}) => {
      const status = arrangedRef.current.find((tab) => tab.runId === runId)?.status;
      if (!leaving && (status === "working" || status === "needs")) return;
      markRunSeen(runId);
    },
    [markRunSeen],
  );
  useEffect(() => {
    held.current = reaching ? held.current ?? new Map(arrangedRef.current.map((tab) => [tab.runId, tab.side])) : null;
  }, [reaching]);

  // Runs seen on another device are seen here too.
  useEffect(() => {
    const elsewhere = serverTabs.filter((tab) => tab.seenRunId && tab.seenRunId === tab.runId).map((tab) => tab.runId);
    if (elsewhere.length) markRunsSeen(elsewhere, { fromServer: true });
  }, [serverTabs]);

  // A first visit treats what already finished as seen.
  useEffect(() => {
    if (!tabs.length) return;
    settleFirstVisit(tabs.filter((tab) => !["queued", "running", "awaiting_confirmation", "awaiting_resolution"].includes(tab.run.status)).map((tab) => tab.runId));
  }, [tabs]);

  const bindsThread = Boolean(slot?.bindsThread);
  // The thread last written in: the next message goes on in it until a new one is started.
  const [lastSent, setLastSent] = useState<Exclude<ReplyTo, "new">>(null);
  // Something open over the page that a message goes on from: its thread is made when one is sent.
  const beginning = useIslandBeginning();
  const beginKey = beginning?.key;
  useEffect(() => {
    if (beginKey) setReplyTo(null);
  }, [beginKey]);
  const focus = replyTo === "new" ? null : replyTo ?? (beginning ? null : slot?.focus ?? slot?.writesIn ?? (bindsThread ? null : lastSent));

  // Who each open thread is with, as its conversation reports it; the composer's edge takes that agent's colour.
  // Only an agent the person chose carries on: one Spectra picked by itself leaves the next message on Auto.
  const [threadAgents, setThreadAgents] = useState<Record<string, string | null>>({});
  useEffect(
    () =>
      spectraBus.on("thread.agent", ({ threadId, kept }) => {
        const agentId = kept ?? null;
        setThreadAgents((current) => (current[threadId] === agentId ? current : { ...current, [threadId]: agentId }));
      }),
    [],
  );
  const threadAgentId = focus ? threadAgents[focus.threadId] ?? undefined : undefined;

  // A thread the page has open is seen, and what is typed goes on in it.
  const focusThread = slot?.focus?.threadId ?? null;
  const workChat = slot?.writesIn?.threadId ?? null;
  useEffect(() => {
    if (focusThread || workChat || bindsThread) setReplyTo(null);
  }, [bindsThread, focusThread, workChat]);
  // A thread opened elsewhere that was not on the rail: it joins the rail while open there and leaves with it.
  const brought = useRef<string | null>(null);
  useEffect(() => {
    if (!focusThread) return;
    for (const tab of allTabs) if (tab.threadId === focusThread && !tab.seen && tab.status !== "working") markSeen(tab.runId);
  }, [allTabs, focusThread, markSeen]);

  // A new thread just sent: the field stays with it.
  const awaitsThread = useRef<{ after: string | undefined } | null>(null);
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    if (!awaitsThread.current || !live || live.id === awaitsThread.current.after) return;
    if (live.status === "failed") {
      awaitsThread.current = null;
      setStarting(false);
    }
    if (!live.runId || !live.threadId) return;
    awaitsThread.current = null;
    setStarting(false);
    const sent = { runId: live.runId, threadId: live.threadId, title: allTabs.find((tab) => tab.runId === live.runId)?.title ?? live.prompt.split("\n")[0] };
    setLastSent(sent);
    if (!bindsThread) setReplyTo((current) => (current === null || current === "new" ? sent : current));
  }, [allTabs, bindsThread, live]);

  /* ------------------------------------------------------------ shapes */

  const show = useCallback((next: Shape | null) => {
    shownRef.current = next;
    setShown(next);
  }, []);

  const elementOf = useCallback((shape: Shape | null) => (shape === "composer" ? composerRef.current?.element() : null), []);
  const boxFor = useCallback((shape: Shape | null) => boxOf(elementOf(shape)), [elementOf]);

  /**
   * Changes the island's shape. Only a composer the user opened to write in
   * (`focus`) takes the keyboard: one that comes to rest because the page
   * changed, or that a hover raised, must never pull the typing out of an
   * editor.
   */
  const go = useCallback(
    async (next: Shape | null, { focus = false }: { focus?: boolean } = {}) => {
      if (next === targetRef.current) {
        // Asked for again (Ctrl J on an open composer): it takes the keyboard back.
        if (next === "composer" && focus) composerRef.current?.focus();
        return;
      }
      targetRef.current = next;
      // A thread chosen to reply in holds while the composer is there.
      if (!next) setReplyTo(null);
      setTarget(next);
      const gen = ++generation.current;
      // Let the next shape lay out at its real size before it is measured.
      await nextFrame();
      if (gen !== generation.current) return;
      if (next === "composer" && focus) focusOnShow.current = true;
      // One object changing shape: the frame stretches from what was there to what comes, and the new contents arrive in it.
      morphShape(frameRef.current, boxFor(shownRef.current), boxFor(next));
      show(next);
    },
    [boxFor, show],
  );

  // The resting shape follows the page and the settings.
  useEffect(() => {
    // A rest chosen just now takes effect at once, under the hand that chose it; words being written still hold it.
    const chosen = restChosen.current;
    restChosen.current = false;
    // Told to fold or hide while it is in use otherwise, it waits for the hand to leave.
    const inUse = chosen
      ? composerRef.current?.hasContent()
      : pointerInside.current || composerRef.current?.hasContent() || composerRef.current?.element()?.contains(document.activeElement);
    if (targetRef.current === "composer" && restShape !== "composer" && inUse) return;
    if (chosen && restShape !== "composer") {
      setView(null);
      setReaching(false);
      const held = document.activeElement;
      if (held instanceof HTMLElement && held.closest("[data-island]")) held.blur();
    }
    void go(restShape);
  }, [go, restShape]);

  /** Light going out from the island: what was sent reached Spectra, or something happened the user should glance at. */
  const radiateFromIsland = useCallback(
    (colour: LightColour, count: number, reach: number) => {
      const figure = life.on && (shownRef.current || sealRef.current) ? islandFigure() : null;
      if (figure) life.radiate(figure, { colour, count, reach });
    },
    [islandFigure],
  );
  const receive = useCallback(() => radiateFromIsland("spectrum", 16, 26), [radiateFromIsland]);

  // Pages keep their last lines clear of the island's resting row.
  useEffect(() => {
    const band = bandRef.current;
    if (!band) return;
    return registerComposerBand(band);
  }, []);

  /* ------------------------------------------------------------ status */

  const questionsAll = useMemo(() => pendingQuestions(engine, tabs), [engine, tabs]);
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const answeredNotes = useAnsweredNotes();
  // Answered anywhere counts: the thread may have taken the answer this card was waiting for.
  const questions = useMemo(() => stillOpen(questionsAll, [...answered, ...answeredNotes.map((note) => note.key)]), [answered, answeredNotes, questionsAll]);

  const status: PrismStatus | null = useMemo(() => {
    if (questions.length || live?.status === "waiting") return "needs";
    const fromTabs = islandStatus(allTabs);
    if (fromTabs === "problem") return fromTabs;
    // The tab comes from the server. Once it says the run has ended, a live view
    // that never heard the end does not keep the island working.
    const liveTab = live?.runId ? allTabs.find((tab) => tab.runId === live.runId) : undefined;
    const liveEnded = Boolean(liveTab && liveTab.status !== "working" && liveTab.status !== "needs");
    if (live && !liveEnded && (live.status === "starting" || live.status === "streaming")) return "working";
    if (live?.status === "failed") return "problem";
    return fromTabs;
  }, [allTabs, live, questions.length]);

  const statusBefore = useRef<PrismStatus | null | undefined>(undefined);
  const sentAt = useRef(0);
  useEffect(() => {
    spectraBus.setQuery("prism.status", { status });
    const before = statusBefore.current;
    statusBefore.current = status;
    // The island lets the light out, so a glance away still catches it.
    const light = statusLight(before, status, performance.now() - sentAt.current);
    if (light === "needs") radiateFromIsland(STATUS_COLOURS.needs, 12, 20);
    else if (light) radiateFromIsland("spectrum", 10, 16);
  }, [radiateFromIsland, status]);
  useEffect(() => () => spectraBus.setQuery("prism.status", { status: null }), []);

  /* ------------------------------------------------------------ notices */

  // A finished or stopped thread's toast opens its view here; the view is set up further down.
  const openRunRef = useRef<(runId: string) => void>(() => {});
  const openRun = useCallback((runId: string) => openRunRef.current(runId), []);

  const [announcement, setAnnouncement] = useState("");
  // The reply peek (ISLAND.md, "Sending"): one card, rising from the tab that finished last, with the others that finished meanwhile under it.
  const [replyPeeks, setReplyPeeks] = useState<readonly string[]>([]);
  // How long a card stays by itself (Settings): null until it is put away, 0 when it never comes up.
  const finishedMs = stayMs(preferences.ai.islandFinished);
  const questionMs = stayMs(preferences.ai.islandQuestions);
  const finishedStay = useRef(finishedMs);
  finishedStay.current = finishedMs;
  const replyPeek = replyPeeks.at(-1) ?? null;
  const [replyPeekShown, setReplyPeekShown] = useState(false);
  const replyPeekRun = useRef<string | null>(null);
  replyPeekRun.current = replyPeek;
  const lastStates = useRef(new Map<string, string>());
  useEffect(() => {
    const previous = lastStates.current;
    const next = new Map<string, string>();
    for (const tab of allTabs) {
      next.set(tab.runId, tab.state);
      const before = previous.get(tab.runId);
      if (!before || before === tab.state || tab.seen) continue;
      const wasMoving = ["working", "waiting", "completing", "reconnecting", "needs_input"].includes(before);
      if (!wasMoving) continue;
      if (tab.state === "completed" || tab.state === "completed_limited") {
        const line = peekLine(tab);
        setAnnouncement(`${tab.title}: ${line?.text || "finished"}`);
        // The answer comes up out of its tab once all of it has been shown, unless the thread is already on screen or its card is open.
        if (line)
          whenShown(tab.runId, () => {
            const onScreenNow =
              currentView.current?.runId === tab.runId ||
              spectraBus.getQuery("side.thread")?.threadId === tab.threadId ||
              slot?.focus?.threadId === tab.threadId;
            if (!onScreenNow && !pageCovers() && finishedStay.current !== 0) setReplyPeeks((now) => [...now.filter((id) => id !== tab.runId), tab.runId]);
          });
        radiateFromIsland(STATUS_COLOURS.done, 14, 24);
      } else if (tab.state === "failed_terminal" || tab.state === "paused") {
        toast.error(`${tab.title} stopped with a problem`, { id: `run:${tab.runId}:problem`, action: { label: "Open", onClick: () => openRun(tab.runId) } });
        setAnnouncement(`${tab.title} stopped with a problem.`);
        radiateFromIsland(STATUS_COLOURS.problem, 8, 14);
      }
    }
    lastStates.current = next;
  }, [allTabs, openRun, radiateFromIsland, slot]);

  // Notifications reach the user here (SHELL.md): the island lights in their colour and the words form from it.
  useEffect(
    () =>
      spectraBus.on("island.notify", ({ id, title, detail, tone }) => {
        const say = tone === "problem" ? toast.error : tone === "needs" ? toast.warning : toast.info;
        say(title, { id: `notification:${id}`, description: detail, action: { label: "Open", onClick: () => spectraBus.emit("notifications.choose", { id }) } });
        setAnnouncement(title);
        radiateFromIsland(NOTICE_COLOUR[tone], 10, 18);
      }),
    [radiateFromIsland],
  );


  /* ------------------------------------------------------------ questions */

  // One thing stands over the island at a time; what waits behind it isn't counted down.
  const front = useRef<IslandFront | null>(null);
  const [homeMenu, setHomeMenu] = useState(false);

  // Questions put aside wait on their thread's tab, counted, until answered or brought back.
  const [later, setLater] = usePutAside();
  // With questions kept from coming up, the ones the person called for.
  const [called, setCalled] = useState<ReadonlySet<string>>(new Set());
  const waitsAside = useCallback(
    // One that no thread's tab or icon could hold stays up until it is answered.
    (asked: PendingQuestion) => later.has(putAsideKey(asked)) || (questionMs === 0 && Boolean(asked.threadId) && !called.has(putAsideKey(asked))),
    [called, later, questionMs],
  );
  const threadOnPage = slot?.focus?.threadId ?? null;
  const { asking, waiting } = useMemo(
    () =>
      sortQuestions(
        questions,
        (threadId) => threadId === threadOnPage || spectraBus.getQuery("side.thread")?.threadId === threadId,
        waitsAside,
      ),
    [questions, threadOnPage, waitsAside],
  );
  const waitingByThread = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { threadId } of waiting) if (threadId) counts.set(threadId, (counts.get(threadId) ?? 0) + 1);
    return counts;
  }, [waiting]);
  const [questionIndex, setQuestionIndex] = useState(0);
  const question = asking.length ? asking[Math.min(questionIndex, asking.length - 1)] : null;
  /** It goes to where it waits; it is not answered, and the run waits with it. */
  const putAside = useCallback(
    (asked: PendingQuestion) => {
      const tab = arrangedRef.current.find((candidate) => candidate.threadId === asked.threadId);
      cardGoes(questionRef.current, homeOf(questionRef.current?.closest<HTMLElement>("[data-island-dock]") ?? null, tab ? tabRefs.current.get(tab.runId) : null));
      setLater((current) => new Set(current).add(putAsideKey(asked)));
      setAnnouncement(asked.threadId ? "The question waits on its thread's tab." : "The question waits on Spectra's icon.");
    },
    [setLater],
  );
  const bringBack = useCallback(
    (which: (asked: PendingQuestion) => boolean) => {
      const keys = questions.filter((candidate) => which(candidate) && waitsAside(candidate)).map(putAsideKey);
      if (!keys.length) return false;
      setCalled((current) => new Set([...current, ...keys]));
      setLater((current) => new Set([...current].filter((key) => !keys.includes(key))));
      setQuestionIndex(0);
      return true;
    },
    [questions, setLater, waitsAside],
  );
  const [questionShown, setQuestionShown] = useState(false);
  const formedQuestions = useRef(new Set<string>());
  // Left alone for a while, it folds onto its tab rather than standing over the page.
  useCardLife(question && questionShown ? question.key : null, question?.threadId || sealed ? questionMs || null : null, () => front.current !== "question" || pointerInside.current || cardInUse(questionRef.current), () => question && putAside(question));
  // Kept from coming up, it is still said that one waits.
  useEffect(() => setHeldBack(waiting.length > 0), [waiting.length]);
  const saidWaiting = useRef(new Set<string>());
  useEffect(() => {
    if (questionMs !== 0) return;
    const fresh = waiting.filter((asked) => !saidWaiting.current.has(asked.key));
    if (!fresh.length) return;
    for (const asked of fresh) saidWaiting.current.add(asked.key);
    setAnnouncement(`${fresh[0].threadTitle}: Spectra has a question. It waits on its tab.`);
  }, [questionMs, waiting]);

  useEffect(() => {
    if (!question) {
      setQuestionShown(false);
      return;
    }
    if (formedQuestions.current.has(question.key)) {
      setQuestionShown(true);
      return;
    }
    formedQuestions.current.add(question.key);
    setAnnouncement(question.kind === "approval" ? "Spectra needs your OK." : "Spectra has a question.");
    // A question wakes a hidden island.
    if (!restRef.current && !targetRef.current) setHidden(false);
    let live = true;
    void (async () => {
      setQuestionShown(false);
      await nextFrame();
      const card = questionRef.current;
      if (!live || !card) return;
      setQuestionShown(true);
    })();
    return () => {
      live = false;
    };
  }, [question]);

  const [justAnswered, setJustAnswered] = useState<{ question: string; label: string; from: number } | null>(null);
  const justAnsweredTimer = useRef<number | undefined>(undefined);
  const answeredRef = useRef<HTMLDivElement>(null);
  const answer = useCallback(
    async (value: QuestionAnswer) => {
      if (!engine || !question) return false;
      const label = questionAnswerLabel(question, value);
      noteAnswered({ key: question.key, runId: question.runId, question: question.prompt, label });
      setJustAnswered({ question: question.prompt, label, from: questionRef.current?.getBoundingClientRect().height ?? 0 });
      window.clearTimeout(justAnsweredTimer.current);
      justAnsweredTimer.current = window.setTimeout(() => {
        cardGoes(answeredRef.current);
        setJustAnswered(null);
      }, ANSWERED_NOTE_MS);
      const accepted = await answerQuestion(engine, question, value, tabs);
      if (!accepted) {
        forgetAnswered(question.key);
        window.clearTimeout(justAnsweredTimer.current);
        setJustAnswered(null);
        return false;
      }
      markSeen(question.runId);
      setAnswered((current) => new Set(current).add(question.key));
      return true;
    },
    [engine, markSeen, question, tabs],
  );

  /* ------------------------------------------------------------ thread view */

  const [view, setView] = useState<{ runId: string; pinned: boolean } | null>(null);
  const currentView = useRef(view);
  currentView.current = view;
  const [viewShown, setViewShown] = useState(false);
  // A thread has one tab, its newest run's: written in while its card is open, the card goes on with it.
  const viewThread = useRef<string | null>(null);
  const viewTab = view ? allTabs.find((tab) => tab.runId === view.runId) ?? allTabs.find((tab) => tab.threadId === viewThread.current) ?? null : null;
  viewThread.current = viewTab?.threadId ?? (view ? viewThread.current : null);
  const viewNow = viewTab?.runId;
  useEffect(() => {
    if (viewNow && !isPendingTab(viewNow)) setView((current) => (current && current.runId !== viewNow ? { ...current, runId: viewNow } : current));
  }, [viewNow]);
  const viewOpen = Boolean(viewTab);
  // It finished under the user's eyes, in a card they pressed open: a card only shown while pointing leaves it unread.
  const viewFinished = view?.pinned && viewTab && !viewTab.seen && viewTab.status !== "working" && viewTab.status !== "needs" ? viewTab.runId : null;
  useEffect(() => {
    if (viewFinished) markSeen(viewFinished);
  }, [markSeen, viewFinished]);

  useEffect(() => {
    if (!viewOpen) {
      setViewShown(false);
      return;
    }
    if (viewShown) return;
    let live = true;
    void (async () => {
      await nextFrame();
      if (!live || !viewRef.current) return;
      // The card grows out of its tab, or out of the reply peek it was opened from.
      morphShape(frameRef.current, growFrom.current ?? boxOf(tabRefs.current.get(view?.runId ?? "")), boxOf(viewRef.current));
      growFrom.current = null;
      setViewShown(true);
    })();
    return () => {
      live = false;
    };
    // Forms once per opening; switching tabs slides the open card instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewOpen]);

  const closeView = useCallback(() => {
    // It folds back into its tab, and the field lets go of the thread it was turned to.
    if (viewShown) morphShape(frameRef.current, boxOf(viewRef.current), boxOf(tabRefs.current.get(view?.runId ?? "")));
    setViewShown(false);
    setView(null);
    setReplyTo((current) => (current && current !== "new" && current.runId === view?.runId ? null : current));
  }, [view, viewShown]);

  const openView = useCallback(
    (runId: string, pinned: boolean) => {
      if (isPendingTab(runId)) return;
      window.clearTimeout(viewTimer.current);
      // Opened over its peek, the card grows from the peek: one surface getting bigger.
      if (replyPeekRun.current === runId && replyPeekRef.current) growFrom.current = boxOf(replyPeekRef.current);
      setView((current) => (current?.pinned && !pinned && current.runId !== runId ? current : { runId, pinned: pinned || Boolean(current?.pinned && current.runId === runId) }));
      // Pointing at a tab only looks: the thread stays unread until it is pressed open.
      if (pinned) markSeen(runId);
    },
    [markSeen],
  );
  useEffect(() => {
    if (!live?.runId || !live.threadId || !replyTo || replyTo === "new" || replyTo.runId !== `pending:${live.id}`) return;
    setReplyTo({ runId: live.runId, threadId: live.threadId, title: allTabs.find((tab) => tab.runId === live.runId)?.title ?? replyTo.title });
    openView(live.runId, true);
  }, [allTabs, live, openView, replyTo]);
  /* ------------------------------------------------------------ reply peek */

  const replyPeekTab = replyPeek ? allTabs.find((tab) => tab.runId === replyPeek) ?? null : null;
  const replyPeekLine = replyPeekTab ? peekLine(replyPeekTab) : null;
  const replyPeekOthers = replyPeeks.slice(0, -1).reverse().flatMap((runId) => allTabs.find((tab) => tab.runId === runId && !tab.seen) ?? []);

  /** It goes back into its tab, which keeps its unread lip. */
  const foldReplyPeek = useCallback((pressed = false) => {
    const runId = replyPeekRun.current;
    if (!runId) return;
    // Pressed, it opens into what was pressed.
    if (!pressed) cardGoes(replyPeekRef.current, homeOf(replyPeekRef.current?.closest<HTMLElement>("[data-island-dock]") ?? null, tabRefs.current.get(runId)));
    setReplyPeekShown(false);
    setReplyPeeks([]);
  }, []);
  // The count stands still while the pointer is over the card or the rail.
  useCardLife(replyPeek && replyPeekShown ? replyPeek : null, finishedMs || null, () => front.current !== "finished" || pointerInside.current || cardInUse(replyPeekRef.current), () => foldReplyPeek());

  const replyPeekOpen = Boolean(replyPeekTab && replyPeekLine);
  useEffect(() => {
    if (!replyPeekOpen) {
      setReplyPeekShown(false);
      return;
    }
    let current = true;
    void (async () => {
      await nextFrame();
      if (!current || !replyPeekRef.current) return;
      setReplyPeekShown(true);
    })();
    return () => {
      current = false;
    };
    // A newer peek replaces the one showing.
  }, [replyPeekOpen, replyPeek]);
  // Never over an open thread card: the card takes its place.
  useEffect(() => {
    if (viewOpen && replyPeek) {
      setReplyPeekShown(false);
      setReplyPeeks([]);
    }
  }, [replyPeek, viewOpen]);
  // Escape puts it away; it never takes the key from what has focus otherwise.
  useEffect(() => {
    if (!replyPeek) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && front.current === "finished") foldReplyPeek();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [foldReplyPeek, replyPeek]);

  const openOnArrival = useRef(false);
  const openThreadRef = useRef<(runId: string, threadId: string, title: string) => void>(() => {});
  useEffect(() => {
    if (!openOnArrival.current || !live?.runId || !allTabs.some((tab) => tab.runId === live.runId)) return;
    openOnArrival.current = false;
    // Only the island keeps a thread open after sending: a thread already full size on the page, or beside it, stays as it is.
    const threadId = live.threadId ?? allTabs.find((tab) => tab.runId === live.runId)?.threadId;
    if (bindsThread || (threadId && (slot?.focus?.threadId === threadId || spectraBus.getQuery("side.thread")?.threadId === threadId))) return;
    // Where pressing a tab puts a thread is where sending opens it: beside the page, or as its card.
    if (threadId && preferences.ai.islandTabOpens !== "card" && !setup.on) openThreadRef.current(live.runId, threadId, live.prompt.split("\n")[0]);
    else openView(live.runId, true);
  }, [allTabs, bindsThread, live?.prompt, live?.runId, live?.threadId, openView, preferences.ai.islandTabOpens, setup.on, slot?.focus?.threadId]);

  useEffect(() => {
    openRunRef.current = (runId) => {
      setReaching(true);
      void go(targetRef.current ?? "composer").then(() => openView(runId, true));
    };
  }, [go, openView]);

  const openThread = useCallback(
    (runId: string, threadId: string, title: string) => {
      openThreadFrom(
        { runId, threadId, title },
        {
          seen: markSeen,
          card: setup.on ? (id) => openView(id, true) : undefined,
          page: slot?.openThread,
          side: (thread) => spectraBus.command("run.openConversation", thread),
          full: (id) => router.push(threadHref(id)),
        },
      );
    },
    [markSeen, openView, router, setup.on, slot],
  );
  openThreadRef.current = openThread;

  const dismiss = useCallback(
    async (runId: string) => {
      if (view?.runId === runId) closeView();
      markSeen(runId, { leaving: true });
      const threadId = arrangedRef.current.find((tab) => tab.runId === runId)?.threadId;
      if (threadId) {
        forgetThread(threadId);
        setLastSent((current) => (current?.threadId === threadId ? null : current));
        setReplyTo((current) => (current && current !== "new" && current.threadId === threadId ? null : current));
      }
      await postSpectra({ action: "hideRunTab", runId }).catch(() => undefined);
      await refreshRunTabs(true);
    },
    [closeView, markSeen, view?.runId],
  );

  // Deleting a chat sends its thread to the Trash, with an undo, and takes it off the island at once.
  const convex = useConvex();
  const tree = useTreeActions();
  const deleteChat = useCallback(
    async (tab: IslandTab) => {
      const placement = tab.threadId
        ? await convex.query(api.orgTree.placementForSource, { kind: "thread", sourceId: tab.threadId }).catch(() => null)
        : null;
      const nodeId = placement?.node.nodeId;
      void dismiss(tab.runId);
      if (!nodeId) {
        toast.success("Chat removed.");
        return;
      }
      await tree.trash([nodeId]).then(
        () => {
          spectraBus.emit("threads.changed", {});
          toast.success("Chat moved to Trash.", {
            action: { label: "Undo", onClick: () => void tree.restore([nodeId]).then(() => spectraBus.emit("threads.changed", {})) },
          });
        },
        () => toast.error("This chat couldn't be deleted. Try again."),
      );
    },
    [convex, dismiss, tree],
  );

  /** Several chats to Trash at once, with one Undo. */
  const deleteChats = useCallback(
    async (tabs: readonly IslandTab[]) => {
      const placements = await Promise.all(
        tabs.map((tab) => (tab.threadId ? convex.query(api.orgTree.placementForSource, { kind: "thread", sourceId: tab.threadId }).catch(() => null) : null)),
      );
      const nodeIds = placements.flatMap((placement) => (placement?.node.nodeId ? [placement.node.nodeId] : []));
      tabs.forEach((tab) => void dismiss(tab.runId));
      if (!nodeIds.length) {
        toast.success(`${tabs.length} chats removed.`);
        return;
      }
      await tree.trash(nodeIds).then(
        () => {
          spectraBus.emit("threads.changed", {});
          toast.success(`${nodeIds.length} chats moved to Trash.`, {
            action: { label: "Undo", onClick: () => void tree.restore(nodeIds).then(() => spectraBus.emit("threads.changed", {})) },
          });
        },
        () => toast.error("These chats couldn't be deleted. Try again."),
      );
    },
    [convex, dismiss, tree],
  );

  useEffect(() => {
    const leaving = brought.current;
    if (leaving === focusThread) return;
    brought.current = focusThread && !arrangedRef.current.some((tab) => tab.threadId === focusThread) ? focusThread : null;
    const tab = leaving ? arrangedRef.current.find((candidate) => candidate.threadId === leaving) : undefined;
    // Closed where it was opened, it goes again, unless it is still working.
    if (tab && tab.status !== "working") void dismiss(tab.runId);
    // Only the thread the page opens matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusThread]);

  /* ------------------------------------------------------------ arranging */

  const place = useCallback(
    (tab: IslandTab, side: IslandSide, index: number) => {
      dragActive.current = false;
      const { order } = dropTab(play, done, tab.runId, side, index);
      placeThread(tab.threadId, tab.runId, side, order, tab.automaticSide);
      held.current?.set(tab.runId, side);
      if (side !== tab.side) setAnnouncement(side === "play" ? `${tab.title} stays in play.` : `${tab.title} put away.`);
    },
    [done, play],
  );

  const tabDrag = useTabDrag({
    play,
    done,
    tabRefs,
    dividerRef,
    onStart: () => {
      dragActive.current = true;
      window.clearTimeout(viewTimer.current);
      if (view && !view.pinned) setView(null);
    },
    onPlace: place,
    onDismiss: (tab) => {
      dragActive.current = false;
      setAnnouncement(`${tab.title} moved to history.`);
      void dismiss(tab.runId);
    },
  });
  const shownPlay = tabDrag.preview.play;
  const shownDone = tabDrag.preview.done;
  useFlip(tabRefs, `${shownPlay.map((tab) => tab.runId).join(",")}|${shownDone.map((tab) => tab.runId).join(",")}`, motion.reduced);

  const [menu, setMenu] = useState<{ tab: IslandTab; x: number; y: number } | null>(null);
  /** Tabs picked together on the rail (Ctrl or Shift and a click), and the one the next Shift runs from. */
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const pickAnchor = useRef<string | null>(null);

  /* ------------------------------------------------------------ hover */

  const scheduleClose = useCallback(() => {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(function close() {
      if (pointerInside.current) return;
      if (currentView.current?.pinned) return;
      if (menuOpen() || dragActive.current || performance.now() < arrivingUntil.current) {
        closeTimer.current = window.setTimeout(close, CLOSE_DELAY);
        return;
      }
      const composer = composerRef.current;
      // A reply being written keeps its thread in view; otherwise leaving puts the card away, chosen or not.
      if (targetRef.current === "composer" && composer?.hasContent()) return;
      const writing = targetRef.current === "composer" && Boolean(composer?.element()?.contains(document.activeElement));
      // A keyboard moving through the island keeps it open as the hand does.
      if (!writing && document.activeElement?.closest("[data-island]") && document.activeElement.matches(":focus-visible")) return;
      setView(null);
      // The field stays up while it has the keyboard.
      if (writing) return;
      setReaching(false);
      void go(restRef.current);
    }, CLOSE_DELAY);
  }, [go]);

  // A phone has no hover to leave: a tap anywhere else puts a raised island
  // back into its icon, unless something is being written in it.
  useEffect(() => {
    if (!phoneRest || target === null) return;
    const away = (event: PointerEvent) => {
      if ((event.target as Element | null)?.closest("[data-island], [role='menu'], [role='dialog'], [role='listbox']")) return;
      if (composerRef.current?.hasContent() || currentView.current?.pinned) return;
      pointerInside.current = false;
      window.clearTimeout(closeTimer.current);
      setView(null);
      setReaching(false);
      void go(restRef.current);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [go, phoneRest, target]);

  // Whatever held the rail up let go while the hand was elsewhere: it goes back down.
  useEffect(() => {
    if (reaching && !view && !pointerInside.current) scheduleClose();
  }, [reaching, scheduleClose, view]);

  const onEnter = () => {
    pointerInside.current = true;
    setReaching(true);
    window.clearTimeout(closeTimer.current);
  };
  const onLeave = () => {
    pointerInside.current = false;
    window.clearTimeout(viewTimer.current);
    schedulePeekClose();
    scheduleClose();
  };

  /* ------------------------------------------------------------ arriving */

  // A thread opened elsewhere: the rail stands up and its tab lands there, crossed by the band.
  useEffect(
    () =>
      spectraBus.on("island.arrive", ({ threadId }) => {
        setHidden(false);
        arrivingUntil.current = performance.now() + ARRIVAL_MS;
        setReaching(true);
        if (!targetRef.current) void go("composer");
        void (async () => {
          await nextFrame();
          const tab = arrangedRef.current.find((candidate) => candidate.threadId === threadId);
          const element = tab ? tabRefs.current.get(tab.runId) : composerRef.current?.element();
          // The tab is there at once; the band crosses it as it lands.
          if (element) markArrival(element);
        })();
      }),
    [go],
  );

  /* ------------------------------------------------------------ sending */

  const send = useCallback(
    (message: ComposerSend) => {
      // Nothing here to send it with yet: the words go back to the field.
      if (!engine) return Promise.resolve(false);
      sentAt.current = performance.now();
      reach("first_island_message");
      // Practice in Setup doesn't count.
      if (!setup.on) setSends(countIslandSend());
      // Answered, a thread brought to the rail stays there.
      if (focus?.threadId === brought.current) brought.current = null;
      const home = islandHome();
      if (life.on && message.wordsRect && home) {
        const r = message.wordsRect;
        const lines = Math.min(4, message.lineCount);
        const ink: [number, number, number] = document.documentElement.classList.contains("dark") ? [243, 241, 236] : [20, 19, 24];
        const strokes = Array.from({ length: lines }, (_, index) => {
          const y = r.y + (r.height / lines) * (index + 0.5);
          const width = index === lines - 1 ? Math.min(r.width, Math.max(60, message.text.length * 7.2) % r.width || r.width) : r.width;
          return { points: [r.x + 4, y, r.x + Math.max(40, width), y], closed: false, width: 5, colour: ink, alpha: 0.22 };
        });
        const trip = life.travel({ strokes }, { absorb: home }, { colour: "spectrum" });
        void within(trip.arrived, 1600).then(receive);
      }
      // Nothing opens at send (ISLAND.md, "Sending"): the words go into the prism and the thread's tab stands on the
      // rail, working; its answer rises from the tab as a peek when it is done. "Open the thread when I send" opens
      // the card over its tab instead, once the run has one.
      quietUntil.current = performance.now() + PRESS_QUIET_MS;
      openOnArrival.current = preferences.ai.openConversationAfterSend;
      const options = {
        ...(slot?.bindsThread ? {} : { threadId: focus?.threadId ?? null }),
        ...(message.references.length ? { references: message.references } : {}),
        ...(message.agentId !== undefined ? { agentId: message.agentId } : {}),
      };
      // Words for a thread still working join its run rather than starting another.
      const working = focus ? allTabs.find((tab) => tab.threadId === focus.threadId && tab.status === "working") : undefined;
      const steering = working?.runId ?? (focus && focus === slot?.focus && engine.submitting ? engine.activeRunId : null);
      if (focus) setLastSent({ runId: "runId" in focus ? String(focus.runId) : "", threadId: focus.threadId, title: focus.title });
      else {
        awaitsThread.current = { after: live?.id };
        setStarting(true);
      }
      const taken = steering
        ? engine.steer(steering, message.text, message.attachments)
        : !focus && beginning
          ? beginning.begin().then((thread) => (thread ? engine.run(message.text, message.attachments, { ...options, threadId: thread.threadId }) : false))
          : engine.run(message.text, message.attachments, options);
      // Refused (the reason shows as a toast): nothing is waiting for a tab, and the field gets its words back.
      return taken.then((accepted) => {
        if (!accepted) {
          if (!focus) {
            awaitsThread.current = null;
            setStarting(false);
          }
        }
        return accepted;
      });
    },
    [allTabs, beginning, engine, focus, live?.id, islandHome, preferences.ai.openConversationAfterSend, receive, setup.on, slot],
  );

  /* ------------------------------------------------------------ keyboard */

  // Ctrl J, the global shortcuts and the rest of the app open the composer here.
  const latestSend = useRef(send);
  latestSend.current = send;
  const compose = useCallback(
    (fresh = false, prefill?: { text?: string; references?: SpectraRunPointer[] }, sendNow = false, agentId?: string) => {
      if (fresh) {
        slot?.startNewThread?.();
        if (!slot?.bindsThread) setReplyTo("new");
        setLastSent(null);
      }
      setHidden(false);
      window.setTimeout(() => {
        void go("composer", { focus: true }).then(() => {
          if (agentId) composerRef.current?.pickAgent(agentId);
          // Sent at once, the words go as the student's own message, from the thread now in focus.
          if (sendNow && prefill?.text) {
            // Words typed into the field on the way (a demonstration types them) go with it.
            if (composerRef.current?.hasContent()) composerRef.current.prefill("", []);
            const { text, references = [] } = prefill;
            // Refused, they wait in the field like typed words do, to be sent again.
            void latestSend.current({ text, references, attachments: [], wordsRect: null, lineCount: 1 })?.then((accepted) => {
              if (!accepted && !composerRef.current?.hasContent()) composerRef.current?.prefill(text, references);
            });
            return;
          }
          // Work handed over without words (picked work to ask about) comes in as references, under an empty field.
          // Setup's demonstration, left halfway, takes its words back out.
          if (prefill?.text || prefill?.references?.length || (prefill?.text === "" && setupScene().on)) composerRef.current?.prefill(prefill.text ?? "", prefill.references);
        });
      }, 0);
    },
    [go, slot],
  );
  useEffect(
    () =>
      spectraBus.on("island.compose", ({ fresh, text, references, send: sendNow, thread, agentId }) => {
        // Pressed in a thread on screen: what is typed goes on in that one.
        if (thread) setReplyTo(bindsThread || slot?.focus?.threadId === thread.threadId ? null : { runId: "", ...thread });
        compose(fresh, { text, references }, sendNow, agentId);
      }),
    [bindsThread, compose, slot?.focus?.threadId],
  );

  /* ------------------------------------------------------------ switcher */

  // Every thread, from anywhere. A page that binds a thread (chat) has its own search and answers instead.
  const [switcher, setSwitcher] = useState<{ query?: string; scope?: ThreadScope } | null>(null);
  const [switcherPointed, setSwitcherPointed] = useState<SpectraThread | null>(null);
  useEffect(() => {
    if (!switcher) setSwitcherPointed(null);
  }, [switcher]);
  useEffect(
    () =>
      spectraBus.on("threads.open", ({ query, scope }) => {
        if (bindsThread) return;
        setHidden(false);
        setSwitcher({ query, scope });
      }),
    [bindsThread],
  );
  const closeSwitcher = useCallback(() => setSwitcher(null), []);

  const shortcuts = useRef<(event: KeyboardEvent) => boolean>(() => false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "j") {
        event.preventDefault();
        compose();
        return;
      }
      if (shortcuts.current(event)) {
        event.preventDefault();
        return;
      }
      if (mod && event.key === ".") {
        event.preventDefault();
        setHidden((current) => !current);
        return;
      }
      if (event.key === "Escape" && view) {
        closeView();
        return;
      }
    };
    // A press anywhere off the island puts the open card away, whether it was
    // chosen or only shown on hover. Work open beside it is part of reading the
    // thread: pressing into an artifact keeps the card up.
    const onDown = (event: PointerEvent) => {
      if (!view) return;
      const target = event.target as Element | null;
      if (target?.closest?.("[data-island], [role='menu'], [data-studio-panel], .spectra-artifact-studio")) return;
      closeView();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [closeView, compose, view]);

  const onRailKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-rail-tab]"));
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && event.altKey) {
      event.preventDefault();
      const runId = (document.activeElement as HTMLElement | null)?.dataset.runId;
      const tab = allTabs.find((candidate) => candidate.runId === runId);
      const step = tab ? stepTab(play, done, tab.runId, event.key === "ArrowLeft" ? -1 : 1) : null;
      if (!tab || !step) return;
      place(tab, step.side, step.index);
      // Crossing the divider moves the button to the other side; keep the focus on it.
      requestAnimationFrame(() => tabRefs.current.get(tab.runId)?.focus());
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const next = buttons[Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowLeft" ? -1 : 1)))];
      next?.focus();
    } else if (event.key === "Delete") {
      const runId = (document.activeElement as HTMLElement | null)?.dataset.runId;
      const tab = allTabs.find((candidate) => candidate.runId === runId);
      // With tabs picked, Delete moves all of them that can go.
      const going = tab && picked.has(tab.runId) ? pickedTabs : tab ? [tab] : [];
      for (const each of going) if (each.status !== "working" && each.status !== "needs") void dismiss(each.runId);
      if (going.length > 1) leavePicks();
    }
  };

  /* ------------------------------------------------------------ render */

  const composerVisible = shown === "composer";
  // Arriving on Home puts the cursor in the field, ready to ask; never over a dialog or a field the user is in,
  // and not on a phone, where it would bring the keyboard up over the thread.
  const homeArrival = useRef(false);
  useEffect(() => {
    if (!atHome || phone || setup.on) {
      homeArrival.current = false;
      return;
    }
    if (homeArrival.current || !composerVisible) return;
    const frame = window.requestAnimationFrame(() => {
      homeArrival.current = true;
      const active = document.activeElement;
      if (active?.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']") && !active.closest("[data-island]")) return;
      if (document.querySelector("[role=dialog][aria-modal=true]")) return;
      composerRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [atHome, composerVisible, phone, setup.on]);
  // Opened to write in: it takes the keyboard on the commit that makes it usable (no longer inert).
  useEffect(() => {
    if (!composerVisible || !focusOnShow.current) return;
    focusOnShow.current = false;
    composerRef.current?.focus();
  }, [composerVisible]);
  const onScreen = (threadId: string) =>
    slot?.focus?.threadId === threadId || spectraBus.getQuery("side.thread")?.threadId === threadId;
  // One line whatever the thread is called: a long name is shortened, never wrapped or cut mid-word.
  // A message sent from here goes on working out of sight, so the empty field says what it is doing now,
  // the same caption its thread shows; given the keyboard, it asks for the next thing.
  // The thread the field writes into says so too, open on the page or not.
  const focusedTab = focus ? allTabs.find((tab) => tab.threadId === focus.threadId) : undefined;
  const workingUnseen = focus
    ? focusedTab?.status === "working" ? focusedTab : undefined
    : allTabs.find((tab) => tab.status === "working");
  const liveCaption = workingUnseen && live?.runId === workingUnseen.runId ? doingNow(live.steps.at(-1)) : undefined;
  // The tab's title as it is now: a reply's first words stand in until the thread is named.
  const focusTitle = focus ? focusedTab?.title ?? focus.title : "";
  const placeholder = !focus && beginning
    ? `Continue from ${shortTitle(beginning.title)}`
    : workingUnseen
    ? workingLine(liveCaption ?? workingUnseen.caption)
    : focus
      // On a phone the thread is all there is on screen, so it needs no name.
      ? replying ? "Reply" : `Continue in ${shortTitle(focusTitle)}`
      : "Ask Spectra anything";
  const focusedPlaceholder = !focus && !beginning && workingUnseen ? "Ask something else" : undefined;

  /* ------------------------------------------------------------ rail */

  const findShown = useCallback(() => elementOf(shownRef.current), [elementOf]);
  const seat = useRailSeat(shown, findShown, bandRef);
  // The tabs go down under the island's own menu, which stands where they do.
  const raised = Boolean(seat) && (composerVisible || reaching) && !homeMenu;
  // The field open with the hand away: only threads in play that want attention stand (working, asking, a
  // problem, unread); the rest rise when the island is hovered or has the keyboard.
  // All of them stand when the person asked for that.
  const settled = raised && !reaching && !preferences.ai.islandTabsAlwaysShown;
  const railHas = composerVisible || allTabs.length > 0;
  // The tab rail stands over the band; the clearance follows it as it comes and goes.
  const lowered = !composerVisible && restShape === null;
  // The island's light: fullest on Home, lower where it rests open, faint when called up from its icon, gone when folded.
  const lightLevel: IslandLightLevel = !composerVisible ? "off" : atHome ? "home" : restShape === "composer" ? "rest" : "low";
  const { writing, lap } = useIslandWriting(lightLevel);
  const lightRunning = allTabs.some((tab) => tab.status === "working");
  const [everOpened, setEverOpened] = useState(false);
  useEffect(() => {
    if (sealed && composerVisible) setEverOpened(true);
  }, [composerVisible, sealed]);
  // On a phone the field stands where the bar at the foot was.
  useLayoutEffect(() => {
    if (!phone || !composerVisible) return;
    document.documentElement.toggleAttribute("data-spectra-composing", true);
    return () => document.documentElement.removeAttribute("data-spectra-composing");
  }, [composerVisible, phone]);
  useEffect(() => refreshComposerBands(), [lowered, railHas, restShape, seat]);
  // The tab in hand: the thread whose card is open, else the thread the field writes into.
  // A message just sent holds the place of its thread until the server lists it.
  const startingTab = starting && !focus ? allTabs.find((tab) => isPendingTab(tab.runId) || tab.runId === live?.runId) : undefined;
  const current = view?.runId ?? (composerVisible ? (focusedTab ?? startingTab)?.runId ?? null : null);
  const inHand = shownDone.slice(RAIL_DONE).find((tab) => tab.runId === current);
  // The tab in hand always stands on the rail, in the last place there is room for.
  const railDone = inHand ? [...shownDone.slice(0, RAIL_DONE - 1), inHand] : shownDone.slice(0, RAIL_DONE);
  /** Threads whose questions have a place of their own: a tab on the rail, or the page itself. */
  const placed = new Set([...shownPlay, ...railDone].map((tab) => tab.threadId));
  if (threadOnPage) placed.add(threadOnPage);

  /** Pressing a thread keeps it open over the island and turns the field to it: a reply is just typed. */
  const pressTab = (tab: IslandTab) => {
    markSeen(tab.runId);
    // A tab holding questions put aside gives them back first.
    if (bringBack((asked) => asked.threadId === tab.threadId)) return;
    // A page that shows one thread changes to it; a thread already beside the page is simply written in.
    if (bindsThread || onScreen(tab.threadId)) {
      window.clearTimeout(viewTimer.current);
      if (view) setView(null);
      setReplyTo(null);
      if (!onScreen(tab.threadId)) openThread(tab.runId, tab.threadId, tab.title);
      void go("composer", { focus: true });
      return;
    }
    // By default a press puts the thread beside the page.
    if (preferences.ai.islandTabOpens !== "card" && !setup.on) {
      window.clearTimeout(viewTimer.current);
      if (view) setView(null);
      setReplyTo(null);
      openThread(tab.runId, tab.threadId, tab.title);
      void go("composer", { focus: true });
      return;
    }
    if (view?.pinned && view.runId === tab.runId) {
      closeView();
      return;
    }
    openView(tab.runId, true);
    replyIn(tab);
  };


  const replyIn = (tab: IslandTab) => {
    setReplyTo({ runId: tab.runId, threadId: tab.threadId, title: tab.title });
    void go("composer", { focus: true }).then(() => composerRef.current?.focus());
  };

  /** A card only shown on hover goes once the hand is off both its tab and the card. */
  const schedulePeekClose = () => {
    window.clearTimeout(peekTimer.current);
    peekTimer.current = window.setTimeout(() => {
      setView((current) => (current && !current.pinned ? null : current));
    }, PEEK_CLOSE_DELAY);
  };
  const keepPeek = () => window.clearTimeout(peekTimer.current);

  /** Opens a tab's card while the hand is on it. */
  const armView = (tab: IslandTab) => {
    window.clearTimeout(viewTimer.current);
    // A thread already on screen (this page's, or the Side's) needs no card over it; nor does a hand just back from a press.
    // Pointing never takes a question from in front of the person.
    if (tabDrag.dragging || front.current === "question" || onScreen(tab.threadId) || performance.now() < quietUntil.current) return;
    viewTimer.current = window.setTimeout(() => openView(tab.runId, false), view ? VIEW_SWITCH_DELAY : VIEW_DELAY);
  };

  /** Its thread as a page of its own, at full size. */
  const openFull = (tab: IslandTab) => {
    window.clearTimeout(viewTimer.current);
    if (view) closeView();
    markSeen(tab.runId);
    router.push(threadHref(tab.threadId));
  };

  const startNew = () => {
    closeView();
    setLastSent(null);
    if (bindsThread) slot?.startNewThread?.();
    else setReplyTo("new");
    setHidden(false);
    void go("composer", { focus: true });
  };

  /**
   * Like a browser's tabs: Ctrl T a new thread, Ctrl and an arrow the next one along. In a field the arrows move
   * the caret, so there they switch only while the island's own field is empty; Ctrl Tab (the desktop app's, since
   * a browser keeps it) switches from anywhere.
   */
  shortcuts.current = (event) => {
    if (event.defaultPrevented || event.altKey || !(event.ctrlKey || event.metaKey) || dialogOpen()) return false;
    if (!event.shiftKey && event.key.toLowerCase() === "t") {
      // The sheet's own table shortcut and the like have first call.
      startNew();
      return true;
    }
    const step =
      event.key === "Tab" && event.ctrlKey ? (event.shiftKey ? -1 : 1) : event.shiftKey ? 0 : event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!step) return false;
    const at = event.target as HTMLElement | null;
    if (event.key !== "Tab") {
      const field = at?.closest?.("input, textarea, select, [contenteditable='true'], [contenteditable=''], [role='grid'], [role='application']");
      if (field && !(field.closest("[data-island]") && !composerRef.current?.hasContent())) return false;
    }
    const row = [...shownPlay, ...railDone].filter((tab) => !isPendingTab(tab.runId));
    if (!row.length) return false;
    const index = row.findIndex((tab) => tab.runId === current);
    const next = index < 0 ? (step > 0 ? 0 : row.length - 1) : (index + step + row.length) % row.length;
    setHidden(false);
    setReaching(true);
    pressTab(row[next]);
    return true;
  };

  /** How the island waits, picked in its own menu. */
  const rest = (where: IslandRest) => {
    if (where === preferences.ai.islandWake) return;
    restChosen.current = true;
    heldAtRest.current = pointerInside.current;
    update("ai", { islandWake: where });
    if (where === "prism") return;
    closeView();
    toast.info(where === "icon" ? "The island folds into Spectra's icon" : "The island waits below the screen's edge", {
      id: "island-rests",
      description: `Move ${where === "icon" ? "near the icon" : "to the bottom of the screen"}, or press Ctrl J, and it opens.`,
      action: { label: "Keep it up", onClick: () => update("ai", { islandWake: "prism" }) },
    });
  };

  const unread = allTabs.filter((tab) => tab.status === "done" || tab.status === "problem" || tab.status === "needs").length;
  // A question still waits for its answer, so only finished threads are marked read.
  const readable = allTabs.filter((tab) => tab.status === "done" || tab.status === "problem");
  const readAll = readable.length ? () => markRunsSeen(readable.map((tab) => tab.runId)) : null;

  // Picked tabs that have left the rail are no longer picked.
  const pickedTabs = allTabs.filter((tab) => picked.has(tab.runId));
  useEffect(() => {
    if (picked.size && pickedTabs.length !== picked.size) setPicked(new Set(pickedTabs.map((tab) => tab.runId)));
  }, [picked, pickedTabs]);
  // Escape lets go of them.
  useEffect(() => {
    if (!picked.size) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPicked(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picked.size]);
  const pick = (tab: IslandTab, intent: "toggle" | "range") => {
    if (isPendingTab(tab.runId)) return;
    const row = [...shownPlay, ...railDone].filter((candidate) => !isPendingTab(candidate.runId)).map((candidate) => candidate.runId);
    setPicked((was) => {
      const next = new Set(was);
      // The thread in hand is where a pick starts from, as a file list's selected row is.
      if (!next.size && current && current !== tab.runId && row.includes(current)) next.add(current);
      const anchor = pickAnchor.current && row.includes(pickAnchor.current) ? pickAnchor.current : current && row.includes(current) ? current : null;
      if (intent === "range" && anchor) {
        const [from, to] = [row.indexOf(anchor), row.indexOf(tab.runId)].sort((a, b) => a - b);
        for (const runId of row.slice(from, to + 1)) next.add(runId);
      } else if (next.has(tab.runId)) next.delete(tab.runId);
      else next.add(tab.runId);
      return next;
    });
    if (intent === "toggle") pickAnchor.current = tab.runId;
    window.clearTimeout(viewTimer.current);
  };
  const leavePicks = () => {
    setPicked(new Set());
    pickAnchor.current = null;
  };

  const railHandlers: RailHandlers = {
    onHover: (tab) => {
      // With Threads open, a tab shows on Threads' own sheet, beside the list, not over it.
      if (switcher) {
        setSwitcherPointed({ _id: tab.threadId, title: tab.title, updatedAt: tab.updatedAt, lastMessageAt: tab.updatedAt } as SpectraThread);
        return;
      }
      keepPeek();
      armView(tab);
    },
    onRemove: (tab) => void dismiss(tab.runId),
    onFull: setup.on ? undefined : openFull,
    onLeave: () => {
      window.clearTimeout(viewTimer.current);
      if (view && !view.pinned) schedulePeekClose();
    },
    onPress: (tab) => {
      window.clearTimeout(viewTimer.current);
      if (tabDrag.consumeClick()) return;
      if (picked.size) leavePicks();
      pressTab(tab);
    },
    onPick: pick,
    onMenu: (tab, x, y) => {
      window.clearTimeout(viewTimer.current);
      if (isPendingTab(tab.runId)) return;
      // The menu stands on its own: a card that opened on hover makes way for it.
      if (view && !view.pinned) closeView();
      setMenu({ tab, x, y });
    },
    onPointerDown: tabDrag.onPointerDown,
  };

  // Both cards stand over their tab, wherever it has gone since.
  const railOrder = `${raised}|${shown}|${allTabs.length}|${[...shownPlay, ...railDone].map((tab) => tab.runId).join()}`;
  const stage = () => ({ centre: stageCentre(), half: stageHalf() });

  const homeMenuTurned = useCallback((open: boolean) => {
    setHomeMenu(open);
    if (open) setSwitcher(null);
  }, []);
  const standing = islandFront({
    // A tab's own menu is a few rows at the pointer, and Threads stays open under it.
    menu: homeMenu || (Boolean(menu) && !switcher),
    threads: Boolean(switcher),
    thread: viewTab ? { threadId: viewTab.threadId, pinned: Boolean(view?.pinned) } : null,
    question,
    answered: Boolean(justAnswered),
    finished: Boolean(replyPeekTab && replyPeekLine),
    pageAsks: Boolean(threadOnPage) && questions.some((one) => one.threadId === threadOnPage),
  });
  front.current = standing;
  const viewOffset = useOverTab({ up: standing === "thread", tab: () => tabRefs.current.get(viewTab?.runId ?? ""), card: () => viewRef.current, stage, moved: `${viewTab?.runId}|${railOrder}` });
  const replyPeekOffset = useOverTab({ up: standing === "finished", tab: () => tabRefs.current.get(replyPeekTab?.runId ?? ""), card: () => replyPeekRef.current, stage, moved: `${replyPeekTab?.runId}|${railOrder}` });

  return (
    <div
      data-island
      data-island-root
      data-front={standing ?? undefined}
      data-marks={islandMarks || undefined}
      data-island-status={status ?? undefined}
      data-light={lightLevel}
      // More tabs than the bar has room for: it is wider, so six of them stand across it with names that can be read.
      data-roomy={allTabs.length > 4 || undefined}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      onPointerDownCapture={(event) => {
        // A press anywhere on the island but a tab (new thread, stop, the field) keeps the tabs under the hand from opening.
        if (!(event.target as Element).closest("[data-island-tab]")) {
          quietUntil.current = performance.now() + PRESS_QUIET_MS;
          window.clearTimeout(viewTimer.current);
        }
      }}
      onFocus={() => setReaching(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null) && !pointerInside.current) scheduleClose();
      }}
      className={cn(
        // The island floats at the bottom centre: of the page between the columns, gliding as they change, or of the screen, staying put.
        // A narrow window has no room to spare, so the screen's middle would lay it over the rail: there it is always the page's.
        "pointer-events-none fixed bottom-0 z-composer-dock flex flex-col items-center gap-2",
        preferences.ai.islandCentre === "screen"
          ? "left-0 right-0 max-[1023px]:left-[calc(var(--spectra-rail-width,0px)+var(--spectra-lead-width,0px))] max-[1023px]:right-[calc(var(--spectra-side-width,0px)+8px)]"
          : "left-[calc(var(--spectra-rail-width,0px)+var(--spectra-lead-width,0px))] right-[calc(var(--spectra-side-width,0px)+8px)]",
        "transition-[opacity,left,right,bottom] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)]",
      )}
      data-island-dock
      data-island-tip={(sends >= TIP_AFTER && !setup.on) || undefined}
    >
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>
      <IslandLight level={lightLevel} writing={writing} running={lightRunning} />
      {/* The island's paper while it changes shape (shape-morph.ts). */}
      <div ref={frameRef} aria-hidden className="island-morph" />
      <WatchPill />

      {/* Each is kept whole while another stands in front of it: a half-written answer is still there after. */}
      {justAnswered ? (
        <div hidden={standing !== "question"} className="pointer-events-auto">
          <AnsweredCard ref={answeredRef} question={justAnswered.question} label={justAnswered.label} from={justAnswered.from} />
        </div>
      ) : question ? (
        <div hidden={standing !== "question"} className="pointer-events-auto">
          <QuestionCard
            ref={questionRef}
            question={question}
            index={Math.min(questionIndex, asking.length - 1)}
            count={asking.length}
            visible={questionShown && standing === "question"}
            onStep={(delta) => setQuestionIndex((current) => (current + delta + asking.length) % asking.length)}
            onLater={() => putAside(question)}
            onAnswer={answer}
            onOpenThread={question.threadId ? () => openThread(question.runId, question.threadId!, question.threadTitle) : undefined}
          />
        </div>
      ) : null}

      {replyPeekTab && replyPeekLine ? (
        <div hidden={standing !== "finished"} className="pointer-events-auto -mb-1" style={{ transform: `translateX(${replyPeekOffset}px)` }}>
          <ReplyPeek
            ref={replyPeekRef}
            line={replyPeekLine}
            title={replyPeekTab.title}
            visible={replyPeekShown && standing === "finished"}
            others={replyPeekOthers.map((tab) => ({
              runId: tab.runId,
              title: tab.title,
              onOpen: () => {
                foldReplyPeek(true);
                pressTab(tab);
              },
            }))}
            onOpen={() => {
              foldReplyPeek(true);
              pressTab(replyPeekTab);
            }}
            onUndo={() => {
              const card = runTabCard(replyPeekTab.source);
              if (card && engine) void engine.onCardAction(card, "revert");
              markSeen(replyPeekTab.runId);
              foldReplyPeek();
            }}
            onShow={(workId, regionId) => {
              if (isCalendarTouch(workId)) router.push(calendarTouchHref(regionId));
              else void spectraBus.command("work.open", { workId, ...(regionId ? { region: { id: regionId } } : {}) });
              markSeen(replyPeekTab.runId);
              foldReplyPeek(true);
            }}
          />
        </div>
      ) : null}

      {viewTab ? (
        <div hidden={standing !== "thread"} className="pointer-events-auto -mb-3 pb-3 transition-transform duration-200 ease-[var(--ease-standard)]" style={{ transform: `translateX(${viewOffset}px)` }} onPointerEnter={keepPeek} onPointerLeave={() => view && !view.pinned && schedulePeekClose()} onPointerDown={() => view && !view.pinned && openView(viewTab.runId, true)}>
          <ThreadView
            ref={viewRef}
            tab={viewTab}
            engine={engine}
            visible={viewShown && standing === "thread"}
            offset={0}
            onOpenSide={setup.on ? undefined : () => {
              closeView();
              openThread(viewTab.runId, viewTab.threadId, viewTab.title);
            }}
            onOpenPage={setup.on ? undefined : () => openFull(viewTab)}
            onReply={() => {
              openView(viewTab.runId, true);
              replyIn(viewTab);
            }}
            onMinimise={closeView}
            onRemove={() => void dismiss(viewTab.runId)}
            onDelete={setup.on || viewTab.workId ? undefined : () => void deleteChat(viewTab)}
          />
        </div>
      ) : null}

      {switcher ? (
        <ThreadSwitcher
          initialQuery={switcher.query}
          scope={switcher.scope}
          onClose={closeSwitcher}
          onNewThread={() => {
            setSwitcher(null);
            compose(true);
          }}
          onChoose={(thread) => {
            setSwitcher(null);
            openThread(thread.lastRunId ?? thread._id, thread._id, thread.title);
          }}
          onRemoveFromIsland={(thread) => {
            const tab = arrangedRef.current.find((candidate) => candidate.threadId === thread._id);
            if (tab) void dismiss(tab.runId);
          }}
          pointed={switcherPointed}
        />
      ) : null}

      {/* The rail stands over the bar: what opens above the island makes room for it. */}
      <div
        ref={bandRef}
        data-lowered={lowered || undefined}
        data-sealed={sealed || undefined}
        data-unrolled={(sealed && everOpened) || undefined}
        // Called up over a page that keeps no room for it.
        data-band-floating={restShape === null || undefined}
        className={cn("island-band relative grid w-full place-items-end", raised && railHas && "mt-8")}
      >
        {seat && railHas ? (
          <IslandRail
            play={shownPlay}
            done={railDone}
            raised={raised}
            settled={settled}
            current={current}
            focusTitle={composerVisible && focus && !focusedTab ? focus.title : null}
            dragging={tabDrag.dragging}
            tabRefs={tabRefs}
            dividerRef={dividerRef}
            follows={seat.follows}
            handlers={railHandlers}
            waiting={waitingByThread}
            onKeyDown={onRailKey}
            picked={picked}
            onNew={startNew}
          />
        ) : null}

        {sealed ? (
          <IslandSeal
            sealRef={sealRef}
            open={target === "composer"}
            status={status}
            unread={unread}
            busy={sealWaits}
            barOf={() => composerRef.current?.element()}
            heldAtStart={heldAtRest.current}
            waiting={waiting.length}
            givesBack={waiting.some((asked) => onlyOnIcon(asked, placed))}
            onOpen={(how) => {
              // Pressed, the icon gives back what waits on it alone; the rest is on its tabs, over the field.
              if (how === "press" && bringBack((asked) => onlyOnIcon(asked, placed))) return;
              void go("composer", { focus: how === "press" });
            }}
            onAway={() => {
              if (!pointerInside.current) scheduleClose();
            }}
          />
        ) : null}

        {/* The composer. */}
        <div
          data-island-bar
          inert={!composerVisible}
          aria-hidden={!composerVisible}
          className={cn(
            "relative col-start-1 row-start-1 justify-self-center transition-opacity duration-150",
            composerVisible
              ? cn("pointer-events-auto opacity-100", restShape === null ? "delay-[30ms]" : "delay-[70ms]")
              : cn("pointer-events-none opacity-0", lowered && "delay-[110ms]"),
          )}
        >
          <IslandComposer
            ref={composerRef}
            draftKey={focus?.threadId ?? beginning?.key ?? "new"}
            threadId={focus?.threadId}
            placeholder={placeholder}
            focusedPlaceholder={focusedPlaceholder}
            visible={composerVisible}
            busy={Boolean(focus && engine?.submitting)}
            threadAgentId={threadAgentId}
            working={Boolean(workingUnseen)}
            unread={unread}
            onStop={engine ? () => void engine.stop() : undefined}
            menu={{
              onThreads: () => setSwitcher((open) => (open ? null : {})),
              rests: phone || hidden ? null : preferences.ai.islandWake,
              onRest: rest,
              onReadAll: readAll,
              onOpenChange: homeMenuTurned,
            }}
            onSend={send}
            onCancel={() => {
              if (view) closeView();
              if (restRef.current === "composer") (document.activeElement as HTMLElement | null)?.blur();
              else void go(restRef.current);
            }}
          />
          <IslandLap key={lap} lap={lap} />
        </div>
      </div>

      {/* The tab being dragged, lifted off the rail. */}
      {tabDrag.ghost ? createPortal(<RailGhost ghost={tabDrag.ghost} tab={allTabs.find((tab) => tab.runId === tabDrag.ghost?.runId)} ghostRef={tabDrag.ghostRef} />, layerRoot()) : null}

      {/* A tab's context menu. */}
      <DropdownMenu open={Boolean(menu)} onOpenChange={(open) => !open && setMenu(null)} modal={false}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="pointer-events-none fixed size-px" style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />
        </DropdownMenuTrigger>
        {menu && picked.has(menu.tab.runId) && pickedTabs.length > 1 ? (
          <PickedTabsMenu
            tabs={pickedTabs}
            onRead={() => markRunsSeen(pickedTabs.filter((tab) => tab.status === "done" || tab.status === "problem").map((tab) => tab.runId))}
            onPlace={(side) => {
              pickedTabs.forEach((tab, index) => place(tab, side, side === "play" ? play.length + index : index));
              leavePicks();
            }}
            onHistory={() => {
              pickedTabs.forEach((tab) => {
                if (tab.status !== "working" && tab.status !== "needs") void dismiss(tab.runId);
              });
              leavePicks();
            }}
            onDelete={() => {
              void deleteChats(pickedTabs.filter((tab) => !tab.workId && tab.status !== "working" && tab.status !== "needs"));
              leavePicks();
            }}
            onLetGo={leavePicks}
          />
        ) : menu ? (
          <DropdownMenuContent side="top" align="start" layer="toast">
            <DropdownMenuItem onSelect={() => openThread(menu.tab.runId, menu.tab.threadId, menu.tab.title)}>
              <MenuGlyph name="openSide" />
              {menu.tab.workId ? "Open its chat" : "Open the thread"}
            </DropdownMenuItem>
            {menu.tab.workId ? (
              <DropdownMenuItem onSelect={() => continueWork(menu.tab.workId!, "chat")}>
                <MenuGlyph name="work" />
                Open the work
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onSelect={() => openView(menu.tab.runId, true)}>
              <MenuGlyph name="conversations" />
              Show it over the island
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {menu.tab.side === "done" ? (
              <DropdownMenuItem onSelect={() => place(menu.tab, "play", play.length)}>
                <MenuGlyph name="pin" />
                Keep in play
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={() => place(menu.tab, "done", 0)}>
                <MenuGlyph name="collapse" />
                Put away
              </DropdownMenuItem>
            )}
            {readAll ? (
              <DropdownMenuItem onSelect={readAll}>
                <MenuGlyph name="done" />
                Mark all as read
              </DropdownMenuItem>
            ) : null}
            {menu.tab.status !== "working" && menu.tab.status !== "needs" ? (
              <>
                <DropdownMenuItem onSelect={() => void dismiss(menu.tab.runId)}>
                  <MenuGlyph name="clock" />
                  {menu.tab.workId ? "Take off the island" : "Move to history"}
                </DropdownMenuItem>
                {/* A work's chat is part of the work: it goes when that does. */}
                {menu.tab.workId ? null : (
                  <DropdownMenuItem className="text-[var(--danger)]" onSelect={() => void deleteChat(menu.tab)}>
                    <span className="grid size-4 shrink-0 place-items-center">
                      <Icon name="trash" size={16} />
                    </span>
                    Delete chat
                  </DropdownMenuItem>
                )}
              </>
            ) : null}
          </DropdownMenuContent>
        ) : null}
      </DropdownMenu>

      {/* Wake from the edge: the bottom of the screen. */}
      {restShape === null && target === null ? (
        sealed ? null : (
          <div aria-hidden data-state={status ?? undefined} className="island-edge" onPointerEnter={() => void go("composer")}>
            <span />
          </div>
        )
      ) : null}
    </div>
  );
}

/** What can be done with several tabs picked together. */
function PickedTabsMenu({
  tabs,
  onRead,
  onPlace,
  onHistory,
  onDelete,
  onLetGo,
}: {
  tabs: readonly IslandTab[];
  onRead: () => void;
  onPlace: (side: IslandSide) => void;
  onHistory: () => void;
  onDelete: () => void;
  onLetGo: () => void;
}) {
  const finished = tabs.filter((tab) => tab.status !== "working" && tab.status !== "needs").length;
  // A work's chat goes with the work, not from here.
  const deletable = tabs.filter((tab) => !tab.workId && tab.status !== "working" && tab.status !== "needs").length;
  const unread = tabs.some((tab) => !tab.seen && (tab.status === "done" || tab.status === "problem"));
  const allDone = tabs.every((tab) => tab.side === "done");
  return (
    <DropdownMenuContent side="top" align="start" layer="toast">
      <DropdownMenuLabel>{tabs.length} threads</DropdownMenuLabel>
      {unread ? (
        <DropdownMenuItem onSelect={onRead}>
          <MenuGlyph name="done" />
          Mark as read
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onSelect={() => onPlace(allDone ? "play" : "done")}>
        <MenuGlyph name={allDone ? "pin" : "collapse"} />
        {allDone ? "Keep in play" : "Put away"}
      </DropdownMenuItem>
      {finished ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onHistory}>
            <MenuGlyph name="clock" />
            Move {finished === tabs.length ? "all" : finished} to history
          </DropdownMenuItem>
          {deletable ? (
            <DropdownMenuItem className="text-[var(--danger)]" onSelect={onDelete}>
              <span className="grid size-4 shrink-0 place-items-center">
                <Icon name="trash" size={16} />
              </span>
              Delete {deletable === 1 ? "1 chat" : `${deletable} chats`}
            </DropdownMenuItem>
          ) : null}
        </>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={onLetGo}>
        <MenuGlyph name="close" />
        Clear selection
      </DropdownMenuItem>
    </DropdownMenuContent>
  );
}

function MenuGlyph({ name }: { name: IconName }) {
  return (
    <span className="grid size-4 shrink-0 place-items-center text-[var(--text-secondary)]">
      <Icon name={name} size={16} />
    </span>
  );
}

/** Spectra's icon doesn't open under a dialog or a menu. */
function sealWaits() {
  return setupScene().held || dialogOpen() || menuOpen();
}

/** A dialog is open over the page: nothing rises over it. */
function dialogOpen() {
  return Boolean(document.querySelector('[role="dialog"]:not([data-island-thread], [data-island-menu]), [role="alertdialog"]'));
}
