"use client";

import { closeHandOpened, HAND_OPENED, openAsHand, stopOpeningAsHand } from "@/components/ui/hand-open";
import { followKeyForPath, followPage } from "../app-map";
import { handPlace, type HandPress, type HandStep } from "../app-map/hand-places";
import { getFollowedAiActorId, isFollowingAi, noteAiLocation, noteAiSurface, untilWritten } from "../collaboration/follow-ai";
import { isRunPerforming } from "../collaboration/performance-stage";
import { getSpectraMotionSnapshot } from "../motion/motion-level";
import { act } from "./acting";
import { tellPlaces } from "../places/ai-in-places";
import { isWritingHere, type WorkDraft } from "./drafts";
import { handWindow, itemIn, linkTo, menuWords, nameOn, objectOnPage, openList, pressTarget, studioOf } from "./find";
import { tabBesideOf } from "../panes/pane-drop";
import { atWork, handOf, handOut, type Hand } from "./hand";
import { forgetCall, forgetLine, isShowing, pageNow, takeTurn, waitingTurns, type Turn, type TurnContext } from "./line";
import { caretIn, setField, type } from "./making";
import { HAND_PACE } from "./motion";
import { inSight, placeOf } from "./place";
import { holdName, type HeldName } from "./rename";
import { veil, type Veil } from "./veil";

/*
 * Plays what Spectra does on the app's own pages, as presses of the controls a
 * person would have used (docs/workspace/07-ai.md, "Spectra's cursor").
 *
 * The change itself is made on the server; nothing here makes it, so a control
 * that is missing or slow never holds the work up. It is played the same way
 * for everyone: the real menu opens, the real window is filled in. What it
 * opens takes no focus and lets every press, scroll and key through
 * (components/ui/hand-open.tsx), so the page stays the person's.
 *
 * Being watched adds one thing: the hand has the page too. It goes where the
 * work is by the links, and scrolls. Any input of theirs takes that back.
 * Otherwise it shows only on what they can already see.
 */

const APPEARS_MS = 2_600;
const PAGE_MS = 6_000;
const LOOK_MS = 60;
/** What it opened with nothing in it to press stays up this long. */
const LOOKED_AT_MS = 900;
/** Beside someone, a hand further behind than this leaves out what else comes. */
const MAX_WAITING = 4;
/** A page Spectra has just gone to may take this long to have what it came for. */
const LOADS_MS = 5_000;
/** Going to a page and waiting for it is part of the turn. */
const TRIP_MS = 20_000;
/** With more to show, something that is not on the page yet is given this long. */
const NEXT_MS = 600;

const watched = (actorId: string) => isFollowingAi() && getFollowedAiActorId() === actorId;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function until<T>(read: () => T | null | undefined | false, ms: number, goOn: () => boolean = () => true): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const found = read();
    if (found) return found;
    if (Date.now() > end || !goOn()) return null;
    await pause(LOOK_MS);
  }
}

/** Shows something in its turn. Beside someone who isn't watching, nothing waits for long. */
function show(actorId: string, turn: Turn) {
  if (!watched(actorId) && waitingTurns(actorId) >= MAX_WAITING) return turn.dropped?.();
  takeTurn(actorId, turn);
}

const pageKey = (page: string, step?: HandStep) => (page === "artifact" ? `artifact:${step?.target ?? ""}` : page);

/** Whether a hand is busy somewhere other than in this artifact. */
export function handIsElsewhere(actorId: string, artifactId: string) {
  const page = pageNow(actorId);
  return page !== undefined && page !== `artifact:${artifactId}`;
}

const pageShown = () => followKeyForPath(window.location.pathname);

/** Whether the person is on the page a place is on. Its sub-pages count: a setting is on Settings. */
function onPage(page: string, step?: HandStep) {
  if (page === "artifact") return Boolean(step?.target && studioOf(step.target));
  return pageShown() === page;
}

/** Points at an element and presses it. False when it is not where the person can see it. */
async function pressOn(hand: Hand, key: string, element: HTMLElement, quick = 1): Promise<boolean> {
  if (!watched(hand.actorId) && !inSight(element)) return false;
  if ((await hand.aim(key, placeOf(element), "point", quick)) !== "there") return false;
  await hand.press();
  return true;
}

function escape(list: HTMLElement) {
  act(() => {
    const on = document.activeElement && list.contains(document.activeElement) ? document.activeElement : list;
    on.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
  });
}

/** Opens what an element opens, the way it is opened: a right press for an object's menu, a press for a list of choices. */
function open(element: HTMLElement, how: "menu" | "list") {
  const box = element.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, clientX: box.left + Math.min(96, box.width / 2), clientY: box.top + box.height / 2 };
  act(() => {
    if (how === "menu") element.dispatchEvent(new MouseEvent("contextmenu", { ...at, button: 2 }));
    else element.dispatchEvent(new PointerEvent("pointerdown", { ...at, button: 0, pointerType: "mouse" }));
  });
}

/** Opens something with the cursor and gives what opened. Never in place of something the person has open themselves. */
async function opened(hand: Hand, element: HTMLElement, run: () => void, ms = 700): Promise<HTMLElement | null> {
  const theirs = openList();
  if (theirs && !theirs.closest(HAND_OPENED)) return null;
  closeHandOpened();
  openAsHand(() => act(run), element);
  const shown = await until(() => handWindow() ?? (openList() !== theirs ? openList() : null), ms);
  stopOpeningAsHand();
  if (!shown || shown.closest(HAND_OPENED) || watched(hand.actorId)) return shown;
  // One that isn't made for this would take the page from them.
  escape(shown);
  return null;
}

/** The real menu opens, the item is pressed, and it closes. The server does what it says. */
async function throughList(hand: Hand, key: string, element: HTMLElement, how: "menu" | "list", words: readonly string[]) {
  const list = await opened(hand, element, () => open(element, how));
  if (!list) return;
  const item = itemIn(list, words);
  if (item) {
    item.dataset.highlighted = "";
    await pressOn(hand, `${key}:item`, item, 0.8);
  }
  shut(list);
}

/** A button that opens a menu or a window: it opens, what was meant in it is pressed, or it is seen for a moment. */
async function throughButton(hand: Hand, key: string, element: HTMLElement, words: readonly string[]) {
  const kind = element.getAttribute("aria-haspopup");
  if (kind === "menu" || kind === "listbox") return throughList(hand, key, element, "list", words);
  const shown = await opened(hand, element, () => element.click());
  if (!shown) return;
  await pause(LOOKED_AT_MS);
  shut(shown);
}

function shut(shown: HTMLElement) {
  if (shown.closest(HAND_OPENED)) closeHandOpened();
  else if (shown.isConnected) escape(shown);
}

async function press(hand: Hand, step: HandStep, entry: HandPress, key: string): Promise<boolean> {
  const root = (entry.on === "control" || entry.on === "object") && step.target ? (studioOf(step.target) ?? document) : document;
  const watching = watched(hand.actorId);
  const find = () => pressTarget(entry, step, root);
  const element = find() ?? (watching ? await until(find, 900, () => watched(hand.actorId)) : null);
  if (!element || !(await pressOn(hand, key, element))) return false;
  if (getSpectraMotionSnapshot().disabled) return true;
  if (entry.on === "control" && element.matches("[aria-haspopup]:not([aria-haspopup='false'])")) await throughButton(hand, key, element, entry.words ?? []);
  if (entry.on === "menu") await throughList(hand, key, element, "menu", menuWords(entry.item));
  if (entry.on === "setting" && step.choice && element.getAttribute("role") === "combobox") await throughList(hand, key, element, "list", [step.choice]);
  return true;
}

/** Pressed for a step already, so the change arriving a moment later is not pointed at twice. */
const pressed = new Map<string, { target: string; at: number }>();

/** What these show is the thing itself being made, once it is there: a block drawn in the week, a task typed into its line. */
const SHOWN_AS_MADE: ReadonlySet<string> = new Set(["calendar.add_event", "calendar.schedule_task", "calendar.add_task"]);

const stepKey = (step: HandStep) => [step.command, step.target, step.to, step.way, step.setting, step.choice, step.name].map((part) => part ?? "").join("|");

/** A step of the AI as it starts: its control is pressed while the change is made. */
export function playStep(actorId: string, step: HandStep, note: string, call: string): void {
  if (typeof window === "undefined") return;
  atWork(actorId, true);
  void tellPlaces(actorId, step);
  if (step.command === "work.create") return playMaking(actorId, call, { name: step.name ?? "", kind: step.kind ?? "document" }, note);
  if (step.command === "library.organize" && (step.kind === "folder" || step.kind === "workspace") && step.name) return playMaking(actorId, call, { name: step.name, kind: step.kind }, note);
  const place = handPlace(step);
  if (!place || (SHOWN_AS_MADE.has(step.command) && step.name)) return;
  // Opening a page is only for someone watching; an asked-for "show me" travels on its own.
  if (!place.press.length && !watched(actorId)) return;
  const row = step.way === "rename" && step.name && step.target && onPage(place.page, step) ? objectOnPage(step.target) : null;
  const name: HeldName | null = row && step.name && !getSpectraMotionSnapshot().disabled ? holdName(row, step.name) : null;
  show(actorId, {
    page: pageKey(place.page, step),
    key: stepKey(step),
    call,
    limitMs: TRIP_MS,
    dropped: () => name?.lift(),
    run: async (turn) => {
      const goOn = () => watched(actorId) && !turn.over();
      if (!onPage(place.page, step)) {
        if (!watched(actorId)) return;
        if (place.page === "artifact") {
          if (step.target) noteAiLocation({ actorId, artifactId: step.target, note, byHand: true });
        } else noteAiSurface({ actorId, route: place.page, ...(step.setting ? { highlight: step.setting } : {}), note }, true);
        if (!(await until(() => onPage(place.page, step), PAGE_MS, goOn))) return;
        const root = () => (step.target && studioOf(step.target)) || document;
        if (place.press.length) await until(() => place.press.some((entry) => pressTarget(entry, step, root())), LOADS_MS, goOn);
      } else if (step.setting && watched(actorId) && !pressTarget({ on: "setting" }, step)) {
        noteAiSurface({ actorId, route: "settings", highlight: step.setting, note }, true);
      }
      const hand = handOf(actorId);
      let did = false;
      for (const [index, entry] of place.press.entries()) {
        if (turn.over()) break;
        did = (await press(hand, step, entry, `${stepKey(step)}:${index}`)) || did;
        // A control and the words it goes by are one thing to press; only a move goes on to where it ends.
        const moves = place.press[index + 1]?.on === "to";
        if (did && !moves) break;
        const taken = did && moves && entry.on === "object" && step.target ? objectOnPage(step.target) : null;
        if (taken) hand.carry(nameOn(taken));
      }
      hand.carry(null);
      if (did) await name?.type(hand, () => !turn.over());
      name?.lift();
      if (did && step.target) pressed.set(actorId, { target: step.target, at: Date.now() });
      hand.rest();
    },
  });
}

/** A call is over. One that did not work is not shown when its turn comes; what it began can be begun again. */
export function endStep(actorId: string, call: string, ok: boolean): void {
  if (ok) return;
  forgetCall(actorId, call);
  const known = begun.get(actorId);
  for (const [workId, by] of known ?? []) if (by === call) known!.delete(workId);
}

/* ------------------------------------------------------------------ *
 * Making something: New, what it is, its name, Create.
 * ------------------------------------------------------------------ */

const NEW: HandPress = { on: "control", command: "work.create" };
const newButton = () => pressTarget(NEW, { command: "work.create" });
const composer = () => document.querySelector<HTMLElement>(".work-composer");

/** The artifacts whose making is in a hand's list already, by task, with the call that makes each: their words keep coming in, piece by piece. */
const begun = new Map<string, Map<string, string>>();

/** An artifact that is being written, from the moment it has a name and a place to open. */
export function playDraft(actorId: string, draft: WorkDraft): void {
  if (typeof window === "undefined" || !draft.workId) return;
  const { workId } = draft;
  const known = begun.get(actorId) ?? new Map<string, string>();
  if (known.has(workId)) return;
  begun.set(actorId, known.set(workId, draft.id));
  atWork(actorId, true);
  const note = `Creating ${draft.title}`;
  playMaking(actorId, draft.id, { name: draft.title, kind: draft.type }, note);
  // Beside someone it opens nothing: it is only known where the work is, for when they want to watch.
  if (!watched(actorId)) return noteAiLocation({ actorId, artifactId: workId, note, byHand: true });
  takeTurn(actorId, {
    page: `artifact:${workId}`,
    call: draft.id,
    limitMs: 150_000,
    run: async (turn) => {
      if (!watched(actorId)) return;
      noteAiLocation({ actorId, artifactId: workId, note, byHand: true, direct: true });
      await untilWritten(actorId, workId, turn);
    },
    // Taken back from Spectra, it is only known where the work is. One that failed leads nowhere.
    dropped: () => void (watched(actorId) || noteAiLocation({ actorId, artifactId: workId, note, byHand: true })),
  });
}

function playMaking(actorId: string, call: string, what: { name: string; kind: string }, note: string) {
  show(actorId, {
    page: "library",
    key: `make|${what.kind}|${what.name}`,
    call,
    run: (turn) => make(actorId, what, note, turn),
  });
}

/** The real window opens, and is filled in and pressed the way a person does. What it makes is already being made. */
async function make(actorId: string, what: { name: string; kind: string }, note: string, turn: TurnContext) {
  // Its editor is read meanwhile, so the page it opens is there to be written on.
  if (watched(actorId) && what.kind !== "folder" && what.kind !== "workspace") {
    void import("../components/artifact-studio-part").then((part) => part.prepareStudio(what.kind)).catch(() => undefined);
    void import("../ai/harness/authoring").catch(() => undefined);
  }
  if (getSpectraMotionSnapshot().disabled || composer()) return;
  if (watched(actorId) && !newButton()) noteAiSurface({ actorId, route: "library", note }, true);
  const button = watched(actorId) ? await until(newButton, PAGE_MS, () => watched(actorId) && !turn.over()) : newButton();
  if (!button) return;
  const hand = handOf(actorId);
  const key = `make:${what.name}`;
  if (!(await pressOn(hand, key, button)) || turn.over()) return;
  const open = await opened(hand, button, () => button.click(), 1_600);
  if (!open?.matches(".work-composer")) return void (open && shut(open));
  const goOn = () => !turn.over() && open.isConnected && open.dataset.state !== "closed";
  // It is still growing to its size as it opens.
  await pause(170);
  const kind = open.querySelector<HTMLElement>(`[data-kind="${what.kind}"]`);
  // Where something of theirs is over the window the cursor isn't seen, but what it does still is.
  if (kind && kind.getAttribute("aria-checked") !== "true") {
    await pressOn(hand, `${key}:kind`, kind);
    if (goOn()) act(() => kind.click());
  }
  const field = open.querySelector<HTMLInputElement>("input[aria-label='Name']");
  if (field && what.name && goOn()) await type(hand, `${key}:name`, (said) => caretIn(field, said), what.name, (text) => act(() => setField(field, text)), goOn);
  const create = open.querySelector<HTMLElement>("button[type='submit']");
  if (create && goOn()) {
    await pressOn(hand, `${key}:create`, create);
    if (goOn()) act(() => create.click());
  }
  // They opened it themselves meanwhile, or its place went out of sight.
  if (open.isConnected && open.dataset.state !== "closed") shut(open);
  hand.rest();
}

/* ------------------------------------------------------------------ *
 * What has landed on a page.
 * ------------------------------------------------------------------ */

export type Landed = {
  page: string;
  /** The thing itself, when there is one to go to. */
  target?: string;
  /** What just happened to it: something new is drawn, anything else is pointed at. */
  made?: "event" | "task" | "folder";
  name?: string;
  /** Goes to the page, for someone watching. */
  go: () => void;
  /** Already on that page, there is nowhere to go. */
  stays: boolean;
  /** What the page does about it, held until it is its turn. */
  effect?: () => void;
};

/** A change that has landed: shown to someone watching on its page, and to anyone who can already see the place. */
export function playLanded(actorId: string, landed: Landed): void {
  if (typeof window === "undefined" || !followPage(landed.page)) {
    landed.effect?.();
    return landed.go();
  }
  const { page, target, made } = landed;
  const watching = watched(actorId);
  // Seen as it is made, it is not there before the cursor is.
  const cover: Veil | null = target && made && !getSpectraMotionSnapshot().disabled && (watching || onPage(page)) ? veil(target) : null;
  // What a press does shows once it has been pressed, for whoever is there to see it.
  const later = watching || (Boolean(landed.effect) && onPage(page));
  if (!watching) {
    if (!later) landed.effect?.();
    landed.go();
    if (!target && !later) return;
  }
  show(actorId, {
    page,
    limitMs: TRIP_MS,
    run: async (turn) => {
      const goOn = () => watched(actorId) && !turn.over();
      try {
        const there = () => (target ? objectOnPage(target) : null);
        if (later) landed.effect?.();
        const went = watched(actorId) && !onPage(page);
        if (watched(actorId)) {
          // New in what is on screen already, it is a moment before the page has it.
          const near = onPage(page) && target ? await until(there, landed.stays ? 0 : 900, goOn) : null;
          if (!onPage(page) || (!near && !landed.stays)) landed.go();
          if (!(await until(() => onPage(page), PAGE_MS, goOn))) return;
        } else if (!onPage(page)) return;
        if (!target) return;
        const last = pressed.get(actorId);
        if (!made && last?.target === target && Date.now() - last.at < 6_000) return;
        const hand = handOf(actorId);
        // The page is only just there: what it shows is still coming.
        if (went) await until(() => (made === "task" ? taskLine() : there()), LOADS_MS, goOn);
        if (made === "task") await typeTask(hand, landed.name ?? "", () => !turn.over());
        const from = Date.now();
        const element = await until(there, APPEARS_MS, () => onPage(page) && !turn.over() && (waitingTurns(actorId) === 0 || Date.now() - from < (went ? APPEARS_MS : NEXT_MS)));
        if (!element) return;
        if (!watched(actorId) && !inSight(element)) return;
        if (made === "event" && cover) await drawBlock(hand, target, element, cover);
        else if (made && cover) await growIn(hand, target, element, cover, page);
        else await hand.aim(`landed:${target}`, placeOf(element));
        hand.rest(watched(actorId) ? 1_400 : undefined);
      } finally {
        cover?.lift();
      }
    },
    dropped: () => {
      cover?.lift();
      if (later) landed.effect?.();
    },
  });
}

/** Runs `step` with how far along it is, 0 to 1, on each frame. */
function over(ms: number, step: (t: number) => void) {
  return new Promise<void>((resolve) => {
    const from = performance.now();
    const frame = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - from) / ms));
      step(t);
      if (t < 1) requestAnimationFrame(frame);
      else resolve();
    };
    requestAnimationFrame(frame);
  });
}
const soft = (t: number) => t * t * (3 - 2 * t);

/** A block in the week: pressed at its hour, drawn down to its end, then its words. */
async function drawBlock(hand: Hand, id: string, element: HTMLElement, cover: Veil) {
  if ((await hand.aim(`draw:${id}`, placeOf(element, { x: 0.32, y: 0.02 }))) !== "there") return;
  await hand.press();
  let t = 0;
  const live = () => objectOnPage(id) ?? element;
  const edge = placeOf(element, { x: 0.32 });
  void hand.aim(`draw:${id}:down`, {
    ...edge,
    element: undefined,
    read: () => placeOf(live(), { x: 0.32, y: Math.max(0.02, t * 0.98) }).read(),
    covered: (point) => placeOf(live()).covered(point),
  }, "drag");
  const height = element.getBoundingClientRect().height;
  await over(Math.min(620, 240 + height * 2.2), (at) => {
    t = soft(at);
    cover.draw(t, 0);
  });
  await over(Math.min(520, 160 + (element.textContent?.length ?? 0) * 9), (at) => cover.draw(1, at));
}

/** The line tasks are written in, when it can be seen. */
const taskLine = () => [...document.querySelectorAll<HTMLInputElement>(".tasks-add input")].find((entry) => inSight(entry)) ?? null;

/** A task is typed into the page's own line, and taken out again as the real one comes in below. */
async function typeTask(hand: Hand, name: string, goOn: () => boolean) {
  const field = taskLine();
  // Something of theirs is in it, or they are about to write in it.
  const theirs = () => document.activeElement === field;
  if (!field || field.value || !name || theirs()) return;
  let last = "";
  await type(hand, `task:${name}`, (said) => caretIn(field, said), name, (text) => act(() => setField(field, (last = text))), () => goOn() && !theirs());
  if (!theirs()) await pause(90);
  if (field.value.startsWith(last)) act(() => setField(field, field.value.slice(last.length)));
}

/** A new folder or task takes its place. */
async function growIn(hand: Hand, id: string, element: HTMLElement, cover: Veil, page: string) {
  cover.lift();
  element.animate?.([{ opacity: 0, transform: "scale(.94)" }, { opacity: 1, transform: "none" }], { duration: 380 / Math.sqrt(HAND_PACE), easing: "cubic-bezier(.2,.8,.2,1)" });
  if (page === "library") await pause(120);
  await hand.aim(`landed:${id}`, placeOf(element));
}

/** Presses the link a person would press to get to `href`, when there is one in sight. */
export async function walkTo(actorId: string, href: string): Promise<void> {
  const link = linkTo(href);
  if (!link || getSpectraMotionSnapshot().disabled) return;
  await pressAndGo(handOf(actorId), `way:${href}`, link);
}

/** A press on the way somewhere: the cursor does not stay behind on the link. */
async function pressAndGo(hand: Hand, key: string, element: HTMLElement) {
  await Promise.race([pressOn(hand, key, element), pause(900)]);
  hand.restAt(key, 1_400);
}

/** Presses what opens an artifact, before it opens: its tab beside the page, or its card. One far down the page is not gone looking for. */
export async function walkToCard(actorId: string, artifactId: string): Promise<void> {
  if (studioOf(artifactId) || getSpectraMotionSnapshot().disabled) return;
  const beside = tabBesideOf(artifactId);
  const tab = beside ? [...document.querySelectorAll<HTMLElement>("[data-pane-tab]")].find((entry) => entry.dataset.paneTab === beside.id) : undefined;
  const way = tab ?? objectOnPage(artifactId);
  if (way && (way === tab || inSight(way))) await pressAndGo(handOf(actorId), `card:${artifactId}`, way);
}

/** A task waits for the person: there is nothing its hand does until they answer. */
export function handWaits(actorId: string): void {
  atWork(actorId, false);
  handOut(actorId)?.rest(1_400);
}

/** Something that waits for the last of a task to be seen waits no longer than this. */
const SEEN_MS = 90_000;
const stillShown = (actorId: string) => isRunPerforming(actorId) || isShowing(actorId) || isWritingHere(actorId);

/** Runs something once all that a task did has been shown here: at once when nothing of it is left to show. */
export function whenShown(actorId: string, then: () => void): void {
  const from = Date.now();
  const look = () => {
    if (stillShown(actorId) && Date.now() - from < SEEN_MS) setTimeout(look, 200);
    else then();
  };
  look();
}

/** A run is over: its hand goes, once all it did has been shown. */
export function endHand(actorId: string): void {
  whenShown(actorId, () => {
    atWork(actorId, false);
    handOut(actorId)?.rest(700);
    pressed.delete(actorId);
    begun.delete(actorId);
    forgetLine(actorId);
  });
}
