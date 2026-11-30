import { HOME_PATH } from "../chat/home-routes";

/*
 * The tour Spectra gives after Setup (SHELL.md,
 * "Onboarding tour"). It is written as Spectra speaking, in the order a
 * student needs it: where to talk to Spectra and how to set up a thread (the
 * mark in the island), then the Library, the calendar with ManageBac, a walk
 * through each part of Devices, ending back on Home with the day's note.
 * Each step names the page it happens on and what it points at; a step whose
 * target is not on the page speaks from the middle of the screen instead.
 */

export type TourPerson = { firstName: string; school: string | null };

/** A choice the step asks for, answered right in Spectra's note. */
export type TourAsk = "reminders" | "bridge" | "subscriptions" | "storage";

export type TourStep = {
  id: string;
  /** The page the step happens on. */
  path: string;
  /** What it points at, in order of preference; none speaks from the middle. */
  targets: string[];
  say: (person: TourPerson) => string;
  ask?: TourAsk;
  /** On Devices: the section the step opens. */
  section?: "overview" | "activity" | "files" | "office" | "settings";
};

const PAGE = "[data-spectra-app-surface]";

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: "composer",
    path: HOME_PATH,
    targets: ["[data-island-composer]", "[data-island-root]"],
    say: ({ firstName, school }) =>
      `Hi ${firstName}, I'm Spectra. I already know your classes${school ? ` at ${school}` : ""} and what's due. Talk to me here: ask, hand me a task, drop in a file or just speak. You see every change as I make it.`,
  },
  {
    id: "thread-settings",
    path: HOME_PATH,
    targets: ["[data-agent-switch]", "[data-island-composer]"],
    say: () =>
      "Press my mark to set up this thread: who answers, which model and how hard I think. Each thread keeps its own.",
  },
  {
    id: "library",
    path: "/library",
    targets: ["section[aria-labelledby='shelf-classes']", PAGE],
    say: () =>
      "Everything we make lands in the Library, on a shelf per class. Open anything and we can work on it side by side.",
  },
  {
    id: "calendar",
    path: "/calendar",
    targets: [PAGE],
    say: ({ school }) =>
      `${school ?? "Your school"}'s ManageBac is already synced: deadlines sit here next to your own plans, and School holds classes, grades and CAS. Ask me to plan your week and I'll fit work around what's due.`,
  },
  {
    id: "devices",
    path: "/connections/computers",
    section: "overview",
    targets: [".hub-band", PAGE],
    say: () =>
      "Your computers connect to Spectra here. This band is live: your class folders are already syncing, and it shows what's moving right now.",
  },
  {
    id: "devices-activity",
    path: "/connections/computers",
    section: "activity",
    targets: ["[data-hub-section='activity']", PAGE],
    say: () =>
      "Activity is every file on its way, and why one waits. Anything that needs you shows up first.",
  },
  {
    id: "devices-files",
    path: "/connections/computers",
    section: "files",
    targets: ["[data-hub-section='files']", PAGE],
    say: () =>
      "Files shows each synced folder and where it lives on your computer. Pause one or add more from here.",
  },
  {
    id: "devices-office",
    path: "/connections/computers",
    section: "office",
    targets: ["[data-hub-section='office']", PAGE],
    say: () =>
      "Office keeps what you opened last in Word, PowerPoint, Excel and OneNote. Add a file in one press and we can work on it together.",
  },
  {
    id: "devices-settings",
    path: "/connections/computers",
    section: "settings",
    targets: ["[data-hub-section='settings']", PAGE],
    say: () =>
      "Settings is where your work lives and what syncs. Everything you chose in setup can change here.",
  },
  {
    id: "start",
    path: HOME_PATH,
    targets: ["[data-home-lead]", "[data-island-composer]", "[data-island-root]"],
    say: ({ firstName }) =>
      `That's it, ${firstName}. Each day starts here with my note on what's coming and what to do first.`,
  },
];
