"use client";

import { followKeyForPath, followPage } from "../app-map";
import { handPlace, type HandPress, type HandStep } from "../app-map/hand-places";
import { getFollowedAiActorId, isFollowingAi, noteAiLocation, noteAiSurface } from "../collaboration/follow-ai";
import { isRunPerforming } from "../collaboration/performance-stage";
import { getSpectraMotionSnapshot } from "../motion/motion-level";
import { itemIn, linkTo, menuWords, objectOnPage, openList, pressTarget, studioOf } from "./find";
import { handOf, handOut, type Hand } from "./hand";
import { inSight, placeOf } from "./place";

/*
 * Plays what Spectra does on the app's own pages, as presses of the controls a
 * person would have used (docs/workspace/07-ai.md, "Spectra's cursor").
 *
 * The change itself is made on the server; nothing here makes it, so a control
 * that is missing or slow never holds the work up. Two ways to see it:
 *
 * - Working beside someone (the usual way): the hand shows only on what they
 *   can already see. It never opens, scrolls, focuses or moves anything, and
 *   presses only look pressed, so the same control still answers the person.
 * - Being watched: the hand has the page. It goes there by the links, scrolls,
 *   opens the menu and presses the item. Any input of theirs takes it back.
 */

const APPEARS_MS = 2_600;
const PAGE_MS = 6_000;
const LOOK_MS = 60;
/** Nothing it shows takes longer; past it, what comes next is not held up. */
const STEP_MS = 12_000;
/** Beside someone, a hand further behind than this skips to what happens now. */
const MAX_WAITING = 3;

const watched = (actorId: string) => isFollowingAi() && getFollowedAiActorId() === actorId;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The input Spectra makes for someone watching is not theirs. */
let acting = false;
export const handIsActing = () => acting;
function act(run: () => void) {
  acting = true;
  try {
    run();
  } finally {
    acting = false;
  }
}

async function until<T>(read: () => T | null | undefined | false, ms: number, goOn: () => boolean = () => true): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const found = read();
    if (found) return found;
    if (Date.now() > end || !goOn()) return null;
    await pause(LOOK_MS);
  }
}

type Turn = { page: string; run: () => Promise<void> };
/** What each hand still has to show; the first is being shown now. */
const lines = new Map<string, Turn[]>();

/**
 * Where a turn goes in line: in the order it was done, but together with what
 * is still to be shown on the same page. Several changes are often made at
 * once, and going back and forth between their pages would show none of them.
 */
export function turnIn(line: readonly { page: string }[], page: string): number {
  const last = line.findLastIndex((turn) => turn.page === page);
  return last < 0 ? line.length : last + 1;
}

/** One hand does one thing at a time. */
function inLine(actorId: string, page: string, run: () => Promise<void>) {
  const line = lines.get(actorId);
  if (line) {
    if (watched(actorId) || line.length < MAX_WAITING) line.splice(turnIn(line, page), 0, { page, run });
    return;
  }
  const turns: Turn[] = [{ page, run }];
  lines.set(actorId, turns);
  void (async () => {
    while (turns[0]) {
      await Promise.race([turns[0].run(), pause(STEP_MS)]).catch(() => undefined);
      turns.shift();
    }
    lines.delete(actorId);
  })();
}

const pageKey = (page: string, step?: HandStep) => (page === "artifact" ? `artifact:${step?.target ?? ""}` : page);

/** Whether a hand still has presses of the app's pages to play. */
export const handIsBusy = (actorId: string) => lines.has(actorId);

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

/** Only for someone watching: the real menu opens, the item is pressed, and it closes. The server does what it says. */
async function throughList(hand: Hand, key: string, element: HTMLElement, how: "menu" | "list", words: readonly string[]) {
  const before = openList();
  open(element, how);
  const list = await until(() => {
    const now = openList();
    return now && now !== before ? now : null;
  }, 500, () => watched(hand.actorId));
  if (!list) return;
  const item = itemIn(list, words);
  if (item) await pressOn(hand, `${key}:item`, item, 0.8);
  if (list.isConnected) escape(list);
}

async function press(hand: Hand, step: HandStep, entry: HandPress, key: string): Promise<boolean> {
  const root = (entry.on === "control" || entry.on === "object") && step.target ? (studioOf(step.target) ?? document) : document;
  const watching = watched(hand.actorId);
  const find = () => pressTarget(entry, step, root);
  const element = find() ?? (watching ? await until(find, 900, () => watched(hand.actorId)) : null);
  if (!element || !(await pressOn(hand, key, element))) return false;
  if (!watched(hand.actorId)) return true;
  if (entry.on === "menu") await throughList(hand, key, element, "menu", menuWords(entry.item));
  if (entry.on === "setting" && step.choice && element.getAttribute("role") === "combobox") await throughList(hand, key, element, "list", [step.choice]);
  return true;
}

/** Pressed for a step already, so the change arriving a moment later is not pointed at twice. */
const pressed = new Map<string, { target: string; at: number }>();

/** A step of the AI as it starts: its control is pressed while the change is made. */
export function playStep(actorId: string, step: HandStep, note: string): void {
  if (typeof window === "undefined") return;
  const place = handPlace(step);
  if (!place) return;
  // Opening a page is only for someone watching; an asked-for "show me" travels on its own.
  if (!place.press.length && !watched(actorId)) return;
  inLine(actorId, pageKey(place.page, step), async () => {
    if (!onPage(place.page, step)) {
      if (!watched(actorId)) return;
      if (place.page === "artifact") {
        if (step.target) noteAiLocation({ actorId, artifactId: step.target, note, byHand: true });
      } else noteAiSurface({ actorId, route: place.page, ...(step.setting ? { highlight: step.setting } : {}), note }, true);
      if (!(await until(() => onPage(place.page, step), PAGE_MS, () => watched(actorId)))) return;
    } else if (step.setting && watched(actorId) && !pressTarget({ on: "setting" }, step)) {
      noteAiSurface({ actorId, route: "settings", highlight: step.setting, note }, true);
    }
    const hand = handOf(actorId);
    let did = false;
    for (const [index, entry] of place.press.entries()) {
      did = (await press(hand, step, entry, `${step.command}:${step.target ?? ""}:${step.setting ?? ""}:${index}`)) || did;
      // A control and the words it goes by are one thing to press; only a move goes on to where it ends.
      if (did && place.press[index + 1]?.on !== "to") break;
    }
    if (did && step.target) pressed.set(actorId, { target: step.target, at: Date.now() });
    hand.rest();
  });
}

/** The page a change belongs to, shown to someone watching in its turn among the presses. Already there, the page stays as it is. */
export function goInTurn(actorId: string, page: string, there: boolean, go: () => void): void {
  if (typeof window === "undefined" || !watched(actorId)) return go();
  inLine(actorId, page, async () => {
    if (!there || !onPage(page)) go();
    await until(() => onPage(page), PAGE_MS, () => watched(actorId));
  });
}

/** A change that has landed: the hand goes to it once it is on the page (a new event, folder or row). */
export function playLanded(actorId: string, page: string, target: string): void {
  if (typeof window === "undefined" || !followPage(page)) return;
  inLine(actorId, page, async () => {
    const last = pressed.get(actorId);
    if (last?.target === target && Date.now() - last.at < 6_000) return;
    if (!onPage(page) && !(watched(actorId) && (await until(() => onPage(page), PAGE_MS, () => watched(actorId))))) return;
    const element = await until(() => objectOnPage(target), APPEARS_MS, () => onPage(page));
    if (!element || (!watched(actorId) && !inSight(element))) return;
    const hand = handOf(actorId);
    await hand.aim(`landed:${target}`, placeOf(element));
    hand.rest(watched(actorId) ? 1_400 : undefined);
  });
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

/** Presses an artifact's card on the page before it opens. */
export async function walkToCard(actorId: string, artifactId: string): Promise<void> {
  const card = objectOnPage(artifactId);
  if (!card || studioOf(artifactId) || getSpectraMotionSnapshot().disabled) return;
  await pressAndGo(handOf(actorId), `card:${artifactId}`, card);
}

/** A run is over: its hand goes, unless its last edit is still being played. */
export function endHand(actorId: string): void {
  const leave = () => {
    if (isRunPerforming(actorId) || lines.has(actorId)) setTimeout(leave, 250);
    else {
      handOut(actorId)?.rest(500);
      pressed.delete(actorId);
    }
  };
  leave();
}
