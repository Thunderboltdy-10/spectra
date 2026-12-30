"use client";

import { spectraBus } from "../events";
import { getRunTabs } from "../island/run-tabs";
import { practiceHelping } from "../data/practice";
import { demoHand, stopped } from "./demo-hand";
import { LESSON } from "./practice-replies";
import { setSetupScene } from "./setup-scene";

/*
 * The island, shown by doing one small thing with it (08, "The island"): in
 * the chat of a practice work, Spectra's own cursor asks for a paragraph to be
 * read and two sources to be found. The reply comes, a helper works beside it,
 * and what it found lands in the same chat. All of it is the real island with
 * practice answers (practice-world.ts); a line above says what is going on.
 * While it runs the island listens to it alone, so a hand passing over can't
 * pull it apart; leaving it early puts everything back.
 */

export const TOUR_LINES = {
  chat: { title: "This is the chat of a work.", about: "What we said before is here, so you never explain it again." },
  ask: { title: "Ask for the next thing.", about: "Say it the way you'd say it to a person." },
  helper: { title: "A bigger job gets a helper.", about: "It looks for the sources while I read your paragraph. You can close this and go on with something else." },
  back: { title: "It all comes back to the same chat.", about: "Come back tomorrow or next week, and it goes on from here." },
} as const;
export type TourLine = keyof typeof TOUR_LINES;

const KEY_MS = 42;

export async function tourIsland(work: { threadId: string; title: string }, say: (line: TourLine) => void, signal: AbortSignal) {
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
    if (quick) spectraBus.emit("island.compose", { text, thread: work });
    else for (let at = 1; at <= text.length; at += 1) {
      spectraBus.emit("island.compose", { text: text.slice(0, at), ...(at === 1 ? { thread: work } : {}) });
      // A person's pace: a little longer after a word.
      await wait(text[at - 1] === " " ? KEY_MS * 1.7 : KEY_MS * (0.7 + ((at * 37) % 10) / 16));
    }
    await wait(260);
  };
  const run = () => getRunTabs().find((entry) => entry.threadId === work.threadId);
  const tab = () => {
    const mine = run();
    return mine ? seen(`[data-island-tab][data-run-id="${CSS.escape(mine.runId)}"]`) : null;
  };

  // While it is shown, the island listens to the tour alone: a hand passing over can't pull it apart.
  const mine = (event: Event) => {
    if (!event.isTrusted || !(event.target instanceof Element) || !event.target.closest("[data-island-dock]")) return;
    event.stopImmediatePropagation();
    if (event.cancelable && event.type !== "wheel") event.preventDefault();
  };
  const HANDS = ["pointerover", "pointerout", "pointermove", "pointerdown", "pointerup", "mousedown", "mouseup", "click", "focusin"] as const;
  for (const name of HANDS) window.addEventListener(name, mine, { capture: true });
  setSetupScene({ wake: "prism", held: true });
  try {
    await until(() => seen(composer) && !document.querySelector(composer)?.closest("[inert]"), 4_000);
    hover(seen(composer));

    say("chat");
    const its = await until(tab, 5_000);
    await wait(500);
    await point(its);
    if (its) press(its);
    await until(() => seen("[data-island-thread]"), 2_500);
    await wait(3_400);

    say("ask");
    const before = run()?.runId;
    await point(seen(composer));
    await type(LESSON);
    const button = await until(() => seen(`${composer} .composer-send[data-ready]`), 2_000);
    await point(button);
    if (button) press(button);

    await until(() => practiceHelping(work.threadId).length, 8_000);
    say("helper");
    await until(() => run()?.runId !== before && run()?.run.status === "completed", 16_000);
    await until(() => !practiceHelping(work.threadId).length, 10_000);

    say("back");
    await wait(5_200);
  } catch (error) {
    if (!stopped(error)) throw error;
  } finally {
    lift();
    leaveIt();
    for (const name of HANDS) window.removeEventListener(name, mine, { capture: true });
    setSetupScene({ held: false });
    // Left halfway through a line: the field is theirs, and empty.
    if (signal.aborted) spectraBus.emit("island.compose", { text: "" });
  }
}
