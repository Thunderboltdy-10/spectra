import { objectSelector, sectionSelector, spectraTargetSelector } from "@/components/ui/spectra-targets";
import { OBJECT_MENUS, pageForPath } from "../app-map";
import type { HandPress, HandStep } from "../app-map/hand-places";
import { HAND_OPENED } from "@/components/ui/hand-open";
import { drawn, inSight } from "./place";

/*
 * Finds on the page what the hand is about to press: by the ids the kit puts
 * on things, then by the words a person reads on them.
 */

const quoted = (value: string) => value.replace(/["\\]/g, "\\$&");
const said = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const PRESSABLE = "button, a[href], summary, input, textarea, select, [role='button'], [role='tab'], [role='radio'], [role='switch'], [role='combobox'], [contenteditable='true']";
/** What Spectra itself draws over the page is never where it works. */
const NEVER = ".spectra-highlight, [data-island-thread], [data-spectra-follow-control], .spectra-hand, [data-island-notice]";

/** The first one in sight; otherwise the first that is drawn at all, which only someone watching is taken to. */
function best(elements: Iterable<HTMLElement>): HTMLElement | null {
  let further: HTMLElement | null = null;
  for (const element of elements) {
    if (element.closest(NEVER) || !drawn(element)) continue;
    if (inSight(element)) return element;
    further ??= element;
  }
  return further;
}

const all = (root: ParentNode, selector: string) => root.querySelectorAll<HTMLElement>(selector);

/** The row, card or block that stands for an id, however its page marks it. */
export function objectOnPage(id: string, root: ParentNode = document): HTMLElement | null {
  const key = quoted(id);
  // Its own row or card first; what stands for it elsewhere (the rail) when that is the one in sight.
  return best([
    ...all(root, objectSelector(id)),
    ...all(root, `[data-work-source="${key}"], [data-work-unit-drop="${key}"], [data-reference-id="${key}"], [data-shelf-select="${key}"]`),
    ...all(root, `[data-rail-node="${key}"], [data-dock-open="${key}"], a[href$="/${key}"]`),
  ]);
}

/** Its accessible name, which may also say its value ("Style: Heading 1"). */
function namedBy(control: HTMLElement, wanted: string) {
  const name = said(control.getAttribute("aria-label"));
  return name === wanted || name.startsWith(`${wanted}: `);
}

/** A control by the words on it, or its accessible name. */
export function controlByWords(words: readonly string[], root: ParentNode = document): HTMLElement | null {
  const controls = [...all(root, PRESSABLE)];
  for (const entry of words) {
    const wanted = said(entry);
    const match = best(controls.filter((control) => namedBy(control, wanted) || said(control.textContent) === wanted || said(control.getAttribute("title")) === wanted));
    if (match) return match;
  }
  return null;
}

/** The control in a setting's row: the choice when it stands there, else what opens the choices, else the switch. */
export function settingControl(row: string, choice?: string): HTMLElement | null {
  const wanted = said(row);
  const rows = [...all(document, "[data-setting-row]")].filter((entry) => said(entry.querySelector(".text-ui")?.textContent) === wanted);
  const shown = best(rows);
  if (!shown) return null;
  if (choice) {
    const option = [...all(shown, "[role='radio']")].find((entry) => said(entry.textContent) === said(choice));
    if (option) return option;
  }
  return best(all(shown, "[role='combobox'], [role='switch'], input, button")) ?? shown;
}

/** The studio showing an artifact here. */
export const studioOf = (artifactId: string) => best(all(document, `.spectra-artifact-studio[data-artifact-id="${quoted(artifactId)}"]`));

export function pressTarget(press: HandPress, step: HandStep, root: ParentNode = document): HTMLElement | null {
  switch (press.on) {
    case "object":
    case "menu":
      return step.target ? objectOnPage(step.target, root) : null;
    case "to":
      return step.to ? objectOnPage(step.to) : null;
    case "control":
      return (press.command ? best(all(root, spectraTargetSelector(press.command))) : null) ?? (press.words ? controlByWords(press.words, root) : null);
    case "setting":
      return step.setting ? settingControl(step.setting, step.choice) : null;
    case "section":
      return best(all(root, sectionSelector(press.id)));
  }
}

/** The words a menu item is drawn with, for whichever object it is on. */
export const menuWords = (item: string) => [
  ...new Set(OBJECT_MENUS.flatMap((menu) => menu.items.filter((entry) => entry.id === item).map((entry) => entry.label))),
  // An item that is already on says the opposite.
  ...(item === "favorite" ? ["Remove from Favorites"] : []),
];

const LISTS = "[role='menu'], [role='listbox']";
const ITEMS = "[role^='menuitem'], [role='option']";

/** The menu or list of choices open now, topmost last. */
export const openList = () => [...all(document, LISTS)].filter((list) => drawn(list) && !list.closest(NEVER)).at(-1) ?? null;

/** The menu, list or window the cursor has open now. */
export const handWindow = () => [...all(document, HAND_OPENED)].filter((entry) => drawn(entry) && entry.dataset.state !== "closed").at(-1) ?? null;

/** What a thing is called where it stands. */
export const nameOn = (element: HTMLElement) =>
  (element.querySelector("[data-node-name], [data-title]") ?? [...all(element, "span, p, h3, strong")].find((entry) => !entry.childElementCount && entry.textContent!.trim().length > 1) ?? element).textContent?.replace(/\s+/g, " ").trim().slice(0, 80) ?? "";

export function itemIn(list: HTMLElement, words: readonly string[]): HTMLElement | null {
  const items = [...all(list, ITEMS)].filter(drawn);
  for (const entry of words) {
    const wanted = said(entry);
    const match = items.find((item) => said(item.textContent) === wanted) ?? items.find((item) => said(item.textContent).startsWith(wanted));
    if (match) return match;
  }
  return null;
}

/** The way to an address a person would press: its link in the rail or among the page's tabs. */
export function linkTo(href: string): HTMLElement | null {
  const path = href.split("?")[0]!;
  const links = [...all(document, "a[href]")].filter((link) => {
    const target = link.getAttribute("href")!.split("?")[0]!;
    return target === path || (link.hasAttribute("data-rail-item") && path.startsWith(`${target}/`));
  });
  // A tab of the page they are on goes there without a link.
  const page = pageForPath(path)?.id;
  const tab = page ? document.getElementById(`panel-tab-${page}`) : null;
  if (tab && inSight(tab)) return tab;
  // The page itself before the page it is part of.
  links.sort((left, right) => right.getAttribute("href")!.length - left.getAttribute("href")!.length);
  return best(links);
}
