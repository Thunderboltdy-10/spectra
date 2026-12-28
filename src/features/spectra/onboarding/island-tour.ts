"use client";

import { spectraBus } from "../events";
import { getRunTabs } from "../island/run-tabs";
import { demoHand, stopped } from "./demo-hand";
import { LESSON } from "./practice-replies";
import { setSetupScene } from "./setup-scene";

/*
 * The island, shown by using it (08, "The island"): Spectra's own cursor
 * types, starts threads, looks into one and carries it on, on the real island
 * with practice answers (practice-world.ts). A line above says what is being
 * shown. While it runs the island listens to it alone, so a hand passing over
 * can't pull it apart; leaving it early puts everything back.
 */

export const TOUR_LINES = {
  ask: { title: "Ask me anything, the way you'd say it.", about: "" },
  tab: { title: "It gets a tab, and I get to work.", about: "Each tab is a conversation. The page you were on stays where it is." },
  more: { title: "You don't have to wait for me.", about: "Press the plus and ask the next thing. I work on both." },
  look: { title: "Point at a tab to look in.", about: "The answer is there, without leaving what you're doing." },
  carry: { title: "Press it to carry on.", about: "What you type now goes to that conversation." },
  knows: { title: "And a new one already knows.", about: "It hasn't been told about the flashcards or the maths. I have your work, your calendar and every thread in mind." },
} as const;
export type TourLine = keyof typeof TOUR_LINES;

const KEY_MS = 42;

export async function tourIsland(say: (line: TourLine) => void, signal: AbortSignal) {
  const { quick, wait, until, seen, point, lift, press } = demoHand(signal);
  let over: Element | null = null;
  const composer = "[data-island-composer]";

  const leaveIt = () => {
    over?.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", relatedTarget: null }));
    over = null;
  };
  /** A hand on it, as far as the island can tell. */
  const hover = (element: Element | null) => {
    if (!element || element === over) return;
    const event = { bubbles: true, pointerType: "mouse", relatedTarget: over } as const;
    over?.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", relatedTarget: element }));
    element.dispatchEvent(new PointerEvent("pointerover", event));
    over = element;
  };

  const type = async (text: string) => {
    if (quick) spectraBus.emit("island.compose", { text });
    else for (let at = 1; at <= text.length; at += 1) {
      spectraBus.emit("island.compose", { text: text.slice(0, at) });
      // A person's pace: a little longer after a word.
      await wait(text[at - 1] === " " ? KEY_MS * 1.7 : KEY_MS * (0.7 + ((at * 37) % 10) / 16));
    }
    await wait(260);
  };
  const send = async () => {
    const button = await until(() => seen(`${composer} .composer-send[data-ready]`), 2_000);
    if (!button) return;
    await point(button);
    press(button);
  };
  const tabOf = (match: RegExp) => {
    const tab = getRunTabs().find((entry) => match.test(entry.thread.title) || match.test(entry.run.userPrompt ?? ""));
    return tab ? seen(`[data-island-tab][data-run-id="${CSS.escape(tab.runId)}"]`) : null;
  };
  const finished = (match: RegExp) => getRunTabs().some((entry) => match.test(entry.thread.title) && entry.run.status === "completed");
  const newThread = async () => {
    hover(seen(composer));
    const add = await until(() => seen("[data-island-rail][data-raised] [data-new]"), 3_000);
    await point(add);
    if (add) press(add);
    await wait(420);
  };

  // While it is shown, the island listens to the tour alone: a hand passing over can't pull it apart.
  const mine = (event: Event) => {
    if (!event.isTrusted || !(event.target instanceof Element) || !event.target.closest("[data-island-dock]")) return;
    event.stopImmediatePropagation();
    if (event.cancelable && event.type !== "wheel") event.preventDefault();
  };
  const HANDS = ["pointerover", "pointerout", "pointermove", "pointerdown", "pointerup", "mousedown", "mouseup", "click", "focusin"] as const;
  for (const type of HANDS) window.addEventListener(type, mine, { capture: true });
  setSetupScene({ wake: "prism", held: true });
  try {
    await until(() => seen(composer) && !document.querySelector(`${composer}`)?.closest("[inert]"), 4_000);
    await wait(500);

    say("ask");
    await point(seen(composer));
    hover(seen(composer));
    await type(LESSON.week);
    await send();

    await until(() => tabOf(/due/i), 5_000);
    say("tab");
    await wait(300);
    await point(tabOf(/due/i));
    await wait(1_900);

    say("more");
    await wait(500);
    await newThread();
    await point(seen(composer));
    await type(LESSON.cards);
    await send();
    await until(() => tabOf(/flashcards/i), 5_000);
    await until(() => finished(/^Due/i), 14_000);
    await wait(700);

    say("look");
    const week = tabOf(/due/i);
    await point(week);
    hover(week);
    await until(() => seen("[data-island-thread]"), 2_500);
    await wait(3_600);

    say("carry");
    const again = tabOf(/due/i);
    await point(again);
    if (again) press(again);
    await wait(800);
    await point(seen(composer));
    await type(LESSON.move);
    await send();
    await until(() => tabOf(/due/i)?.dataset.state === "working", 3_000);
    await until(() => finished(/^Due/i), 9_000);
    await wait(3_000);

    say("knows");
    await until(() => finished(/flashcards/i), 12_000);
    await newThread();
    await point(seen(composer));
    await type(LESSON.tonight);
    await send();
    const tonight = await until(() => tabOf(/tonight/i), 5_000);
    await point(tonight);
    if (tonight) press(tonight);
    await until(() => finished(/tonight/i), 14_000);
    await wait(3_800);
  } catch (error) {
    if (!stopped(error)) throw error;
  } finally {
    lift();
    leaveIt();
    for (const type of HANDS) window.removeEventListener(type, mine, { capture: true });
    setSetupScene({ held: false });
    // Left halfway through a line: the field is theirs, and empty.
    if (signal.aborted) spectraBus.emit("island.compose", { text: "" });
  }
}
