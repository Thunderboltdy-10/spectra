import type { WorkStorage } from "../bridge/device-works";
import { betweenBoth, folderBothWays, whereItLives } from "./setup-figures";

/*
 * Setup's script (08), as plain data: the steps for this person, where in the
 * app each happens, what Spectra says there, what it lights and which answers
 * it takes. Hello, the island and the end have the whole window and words of
 * their own (setup-stage.tsx, setup-finish.tsx); the rest are said beside the
 * page they are about, and every answer changes something real (setup.tsx).
 */

export type SetupStepId = "hello" | "island" | "brief" | "library" | "work" | "ai" | "desktop" | "accounts" | "add" | "storage" | "finish" | "computer" | "folders" | "plans" | "ready";

/** A whole account's first day, or Spectra for desktop seen for the first time by someone who is set up already. */
export type SetupFlow = "account" | "desktop";

const ORDER: readonly SetupStepId[] = ["hello", "island", "brief", "library", "work", "ai", "desktop", "accounts", "add", "storage", "finish"];
const DESKTOP_ORDER: readonly SetupStepId[] = ["computer", "folders", "plans", "storage", "ready"];

/** An answer as it is kept: what it set, and the words shown as the person's reply. */
export type SetupAnswer = { value: string; label: string; /** What this brings in becomes workspaces and works by itself. */ make?: boolean };
export type SetupAnswers = Partial<Record<SetupStepId, SetupAnswer>>;

export type SetupContext = {
  name: string | null;
  /** The school's classes can be chosen: they become the workspaces. */
  school: boolean;
  phone: boolean;
  /** Spectra for desktop runs on this computer (Windows and Mac). */
  desktop: boolean;
  /** Spectra for desktop can never be on it (a Chromebook): work is kept online. */
  onlineOnly: boolean;
  computer: "Mac" | "computer";
  /** Spectra for desktop is here and joined already. */
  joined?: boolean;
  answers: SetupAnswers;
};

/** Spectra for desktop, after its step: on this computer, downloaded and on its way, or left for later. */
export const DESKTOP_ON = "on";
export const DESKTOP_COMING = "coming";

/** The steps for this person here. Where work is kept is only a question once there is a computer to keep it on. */
export function setupSteps({ flow = "account", desktop, onlineOnly, phone, answers }: Pick<SetupContext, "desktop" | "onlineOnly" | "phone" | "answers"> & { flow?: SetupFlow }): SetupStepId[] {
  if (flow === "desktop") return [...DESKTOP_ORDER];
  return ORDER.filter((id) => {
    if (id === "desktop") return desktop;
    if (id === "storage") return desktop && !onlineOnly && Boolean(answers.desktop?.value);
    // The Add sheet is a wide one: on a phone the Library's own button says enough.
    if (id === "add") return !phone;
    return true;
  });
}

/** Steps an older Setup may have saved, resumed at the one that asks the same now. */
const OLDER: Record<string, SetupStepId> = {
  welcome: "hello",
  look: "island",
  changes: "island",
  calendar: "library",
  assistants: "ai",
  classes: "library",
  passport: "ai",
  bridge: "desktop",
  subscriptions: "desktop",
  computers: "desktop",
  embeds: "add",
  syncs: "add",
  try: "finish",
  done: "finish",
};

/** Where to carry on: the step saved, or the next one there is when it doesn't apply here. */
export function resumeStep(steps: readonly SetupStepId[], saved: string): SetupStepId {
  const id = (OLDER[saved] ?? saved) as SetupStepId;
  if (steps.includes(id)) return id;
  const rank = ORDER.indexOf(id);
  if (rank < 0) return steps[0]!;
  return steps.find((step) => ORDER.indexOf(step) > rank) ?? steps.at(-1)!;
}

export type SetupPlace = { path: string; /** What to light there (highlight/highlight.ts). */ light?: string };

/** Where in the app a step happens; the ones without a place have the whole window. */
export const SETUP_PLACES: Record<SetupStepId, SetupPlace | null> = {
  hello: null,
  island: null,
  brief: { path: "/home", light: "setup.morning" },
  library: { path: "/library", light: "Workspaces" },
  work: { path: "/library", light: "Works" },
  ai: { path: "/library" },
  desktop: { path: "/connections/computers", light: "devices.pair" },
  accounts: { path: "/connections", light: "Your connections" },
  add: { path: "/library" },
  storage: { path: "/connections/settings", light: "storage" },
  finish: null,
  computer: null,
  folders: { path: "/connections/computers", light: "Add a folder or file" },
  plans: { path: "/connections/computers" },
  ready: null,
};

export type SetupOption = { value: string; label: string; about?: string; recommended?: boolean };

export const NO_BRIEF = "none";
/** "Another time" is answered with one of their own. */
export const OWN_TIME = "own";
export const BRIEF_TIMES = ["07:00", "08:00", "09:00"] as const;

/** A time as this person reads it. */
export function clockLabel(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return new Date(2026, 0, 1, hours, minutes).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

const STORAGE: Record<WorkStorage, SetupOption> = {
  device_backup: { value: "device_backup", label: "On this computer, with a daily backup", about: "Fast, works offline, and safe if it is lost" },
  cloud: { value: "cloud", label: "Online", about: "The same on every computer, as you type. Best if you use more than one" },
  device_only: { value: "device_only", label: "Only on this computer", about: "Nothing online. If it is lost, so is your work" },
};

/** The answers a step offers. A step without any here has a part of its own (setup-answers.tsx). */
export function setupOptions(step: SetupStepId): SetupOption[] | null {
  switch (step) {
    case "work":
      return [{ value: "ok", label: "Makes sense" }];
    case "add":
      return [{ value: "ok", label: "Got it" }];
    case "storage":
      return [{ ...STORAGE.device_backup, recommended: true }, STORAGE.cloud, STORAGE.device_only];
    default:
      return null;
  }
}

const join = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join("\n\n");

/** A picture made of the app's own parts goes here in what is said (setup-picture.tsx). */
export const PICTURE = "[[picture]]";

/** What Spectra says at a step beside the app, as Markdown. */
export function setupSays(step: SetupStepId, context: SetupContext): string {
  switch (step) {
    case "brief":
      return join(
        "This is **Home**, where you start your day.",
        "Every morning I leave you a short brief here: what's coming, and what to do first. This one is an example.",
        "**When should it be ready?**",
      );
    case "library":
      return context.school
        ? join(
            "This is your **Library**, and these are your **workspaces**: one for each class. Its files, its tasks from ManageBac and everything we make for it stay together.",
            PICTURE,
            "**Which classes are yours this year?**",
          )
        : join(
            "This is your **Library**. It's made of **workspaces**: one for each thing you do. A subject, a club, a job. Its files, its tasks and everything we make for it stay together.",
            PICTURE,
            "**Shall we make a few?**",
          );
    case "work":
      return join(
        "A workspace holds all of a subject. A **work** is one thing you're doing in it: an essay, a test to study for, a project.",
        PICTURE,
        "It remembers where you stopped and what comes next. Press **Continue** and you're back, with everything open.",
      );
    case "ai":
      return join("To get your first works ready, I'd like to know what you're in the middle of. Another AI may already know.", "**Do you use one of these?**");
    case "desktop":
      return join(
        `**Spectra for desktop** joins this ${context.computer} to your Spectra.`,
        betweenBoth(context.computer),
        context.joined ? "It only reaches the folders you pick. It's on here already, so there's nothing to do." : "It only reaches the folders you pick. **Shall we put it on?**",
      );
    case "accounts":
      return join("Now the rest of what you use. Files, events and tasks come in beside yours, and stay up to date.", "**Which of these do you use?** Connect as many as you like. I only see what you choose.");
    case "add":
      return join(
        "This is **Add**. Whatever you want in Spectra, from anywhere you've connected, comes in here.",
        "Tick what you want, then choose. **Copy** makes one that's only in Spectra. **Sync** keeps the two the same, both ways.",
        "I'll show you, then have a go. Nothing is added for now.",
      );
    case "folders":
      return join("Pick a **folder** you work in: a subject, a project. It comes into your Library as it is, and what you change on either side changes on the other.", folderBothWays(context.computer), "**Which one first?** I only see the ones you pick.");
    case "plans":
      return join("Do you pay for **ChatGPT** or **Claude**? Then I can think with your own plan here, and it doesn't use up anything of mine.", "**Shall I use one of them?**");
    case "storage":
      return context.answers.desktop?.value === DESKTOP_ON
        ? join("With Spectra on this computer, your work can live right here.", whereItLives("one"), "**Where should I keep it?**")
        : "Spectra for desktop is still on its way. Open the file you downloaded and sign in there. I'll notice, and we carry on here.";
    default:
      return "";
  }
}

/** What Spectra says back, still on the page the answer changed; nothing where the next step says enough. */
export function setupReplies(step: SetupStepId, value: string, context: SetupContext): { text: string; light?: string } | null {
  switch (step) {
    case "brief":
      return value === NO_BRIEF ? { text: "No brief, then. The switch is in Settings if you change your mind." } : { text: `It'll be here by ${clockLabel(value)}.` };
    case "library":
      if (context.school) return { text: value ? "They're coming in now, with their tasks. I'll keep at it while we carry on." : "No classes, then. You can pick them in School any time." };
      return value ? { text: "There they are. What belongs to each goes in by itself." } : { text: "Fine. I'll suggest some once I know your things." };
    case "ai":
      return value.endsWith(":brought") ? { text: "I'm reading it now. By the time we're done, what's in it will be ready." } : null;
    case "desktop":
      return value === DESKTOP_COMING ? { text: "Open it once it's downloaded. We can carry on meanwhile." } : value ? { text: "Good. They're joined." } : null;
    case "accounts":
      return value ? { text: "They're coming in while we carry on." } : null;
    case "folders":
      return value ? { text: value === "one" ? "It's coming in now." : "They're coming in now." } : null;
    case "storage":
      return value === "later"
        ? { text: "Then I'll ask you when it's here. Until then your work is kept online." }
        : { text: value === "cloud" ? "Online it is." : value === "device_backup" ? "Good. A copy goes online once a day." : "Only there, then. I'd still keep a copy somewhere safe." };
    default:
      return null;
  }
}

/** Skipping is only for bringing in something from outside; this is what it means. */
export const SKIP_MEANS = {
  accounts: "Then your Google, Microsoft and Notion things stay outside Spectra, and I can't use them when I help you. You can connect one here whenever you like.",
  folders: "Then nothing on this computer is in Spectra yet. You can add a folder on this page whenever you like.",
  desktop: (context: Pick<SetupContext, "computer">) => `Then folders and Office files on this ${context.computer} stay out of reach, and your work is kept online. You can add it on this page.`,
} as const;

/** Names as they were typed: a comma apart, each once. */
export function namesOf(typed: string) {
  const seen = new Set<string>();
  return typed
    .split(/[,;\n]+/)
    .map((name) => name.replace(/\s+/g, " ").trim().slice(0, 80))
    .filter((name) => name && !seen.has(name.toLowerCase()) && Boolean(seen.add(name.toLowerCase())));
}
