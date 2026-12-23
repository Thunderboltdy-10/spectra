"use client";

import { sectionSelector, spectraTargetSelector } from "@/components/ui/spectra-targets";
import { toast } from "@/components/ui/toast";
import type { CatalogCommand } from "../commands/ai-reach";
import { placedAction } from "../app-map";
import { presentAppControl } from "../collaboration/app-choreography-host";
import { visibleBox } from "../collaboration/ai-touch";
import { getSpectraMotionSnapshot } from "../motion/motion-level";

/*
 * Show me (08, "The intro" and "The help panel"): Spectra's cursor goes to the
 * control the App Map places for a command and presses it, while the person
 * watches. The same spark and band as the AI's own work (07's performer), so
 * help looks like Spectra doing it, not a slideshow. Reduced motion: the
 * control is ringed, then pressed.
 */

const TRAVEL_MS = 520;
const PRESSABLE = "button, a[href], [role='button'], [role='menuitem'], input, textarea, [contenteditable='true']";

function shownTarget(command: string): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(spectraTargetSelector(command))) if (visibleBox(element)) return element;
  return null;
}

const EDITABLE = "textarea, input:not([type='hidden']), [contenteditable='true']";

/** The control itself: a wrapper's text field (the composer), its first button, or the element. */
function pressable(element: HTMLElement): HTMLElement {
  if (element.matches(PRESSABLE)) return element;
  return element.querySelector<HTMLElement>(EDITABLE) ?? element.querySelector<HTMLElement>(PRESSABLE) ?? element;
}

/** Menus open on pointer down; buttons on click. Both, as a person's press does. */
function press(element: HTMLElement) {
  const control = pressable(element);
  if (control.matches("input, textarea, [contenteditable='true']")) {
    control.focus();
    return;
  }
  const box = control.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, button: 0, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, pointerType: "mouse" } as const;
  control.dispatchEvent(new PointerEvent("pointerdown", at));
  control.dispatchEvent(new PointerEvent("pointerup", at));
  // A menu trigger that opened on pointer down ignores the click; everything else answers it.
  if (control.getAttribute("aria-haspopup") === "menu" && control.getAttribute("aria-expanded") === "true") return;
  control.click();
}

function ring(element: HTMLElement) {
  element.setAttribute("data-show-me", "");
  window.setTimeout(() => element.removeAttribute("data-show-me"), 1_200);
}

/* Every command's words are a long list; only a guide on screen needs them. */
let find: ((id: string) => CatalogCommand | undefined) | null = null;
export const readCommandWords = () =>
  import("../commands/ai-reach").then(
    ({ catalogCommand }) => {
      find = catalogCommand;
    },
    () => undefined,
  );

/** The words a Show me button uses for a command. */
export function showMeLabel(command: string) {
  return find?.(command)?.title ?? "Show me";
}

/**
 * The words the page itself puts on the control, when it is on screen: a page
 * may name a shared command its own way (Agents calls "Create artifact" New
 * agent), and the chip should say what the person will see pressed.
 */
export function shownLabel(command: string) {
  if (typeof document === "undefined") return null;
  const element = shownTarget(command);
  if (!element) return null;
  const control = pressable(element);
  const words = (control.getAttribute("aria-label") || control.textContent || "").replace(/\s+/g, " ").trim();
  return words && words.length <= 40 ? words : null;
}

/** Shows the command being done on this page. False when its control isn't here. */
export async function showMe(command: string): Promise<boolean> {
  if (typeof window === "undefined") return false;
  let element = shownTarget(command);
  if (!element) {
    // Folded away: bring its section into view first, then look again.
    const section = placedAction(command)?.action.section;
    const home = section ? document.querySelector<HTMLElement>(sectionSelector(section)) : null;
    home?.scrollIntoView({ block: "center", behavior: getSpectraMotionSnapshot().reduced ? "auto" : "smooth" });
    await new Promise((resolve) => window.setTimeout(resolve, 260));
    element = shownTarget(command);
  }
  if (!element) {
    await readCommandWords();
    toast(`${showMeLabel(command)} isn't on this page right now`, { duration: 3_000 });
    return false;
  }
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
  const motion = getSpectraMotionSnapshot();
  if (motion.reduced || motion.disabled) {
    ring(element);
    await new Promise((resolve) => window.setTimeout(resolve, 360));
    press(element);
    return true;
  }
  const release = presentAppControl("spectra", `show-me:${command}`, element);
  ring(element);
  await new Promise((resolve) => window.setTimeout(resolve, TRAVEL_MS));
  press(element);
  window.setTimeout(release, 240);
  return true;
}

let pending: { command: string; path: string } | null = null;

/** Show me on another page: performed once that page has opened and settled (HelpMount). */
export function showMeAfter(path: string, command: string) {
  pending = { command, path };
}

/** The Show me waiting for this page, taken once. */
export function takePendingShowMe(pathname: string): string | null {
  if (!pending || !pathname.startsWith(pending.path)) return null;
  const { command } = pending;
  pending = null;
  return command;
}
