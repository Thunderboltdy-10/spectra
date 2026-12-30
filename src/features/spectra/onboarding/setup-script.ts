import type { WorkStorage } from "../bridge/device-works";
import { readModelSettings, writeChoice, type ModelSettings } from "../../../../shared/models";
import { betweenBoth, folderBothWays, whereItLives } from "./setup-figures";

/*
 * Setup's script (08), as plain data: the steps for this person, where in the
 * app each happens, what Spectra says there, what it lights and which answers
 * it takes. Hello, the island and the end have the whole window and words of
 * their own (setup-stage.tsx, setup-finish.tsx); the rest are said beside the
 * page they are about, and every answer changes something real (setup.tsx).
 */

export type SetupStepId = "hello" | "brief" | "library" | "work" | "talk" | "ai" | "permissions" | "desktop" | "accounts" | "add" | "storage" | "plans" | "model" | "finish" | "computer" | "folders" | "ready";

/** A whole account's first day, or Spectra for desktop seen for the first time by someone who is set up already. */
export type SetupFlow = "account" | "desktop";

/* The island ("talk") comes after works: a work has one chat that lasts, and the island is where it is. */
const ORDER: readonly SetupStepId[] = ["hello", "brief", "library", "work", "talk", "ai", "permissions", "desktop", "accounts", "add", "storage", "plans", "model", "finish"];
const DESKTOP_ORDER: readonly SetupStepId[] = ["computer", "folders", "plans", "storage", "model", "ready"];

/** The four choices of the model step, as one answer. */
export const keptModels = ({ main, helpers, simple, atLimit }: ModelSettings) =>
  JSON.stringify({ main: writeChoice(main), helpers: typeof helpers === "string" ? helpers : writeChoice(helpers), simple: typeof simple === "string" ? simple : writeChoice(simple), atLimit: atLimit.map(writeChoice) });
export function modelsKept(value: string): ModelSettings | null {
  try {
    return readModelSettings({ models: JSON.parse(value) });
  } catch {
    return null;
  }
}

/** An answer as it is kept: what it set, and the words shown as the person's reply. */
export type SetupAnswer = { value: string; label: string; /** What this brings in becomes workspaces and works by itself. */ make?: boolean; /** What was chosen, by name, to say later what is being set up. */ names?: string[] };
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

/** They named ChatGPT or Claude when asked which AI they use: a plan of theirs may be worth connecting. */
const usesPlan = (answers: SetupAnswers) => /^(ChatGPT|Claude)\b/.test(answers.ai?.value ?? "");

/** The steps for this person here. Where work is kept is only a question once there is a computer to keep it on, and which model only once there is a plan. */
export function setupSteps({ flow = "account", desktop, onlineOnly, phone, answers }: Pick<SetupContext, "desktop" | "onlineOnly" | "phone" | "answers"> & { flow?: SetupFlow }): SetupStepId[] {
  const model = Boolean(answers.plans?.value);
  if (flow === "desktop") return DESKTOP_ORDER.filter((id) => id !== "model" || model);
  const here = desktop && !onlineOnly && Boolean(answers.desktop?.value);
  return ORDER.filter((id) => {
    if (id === "desktop") return desktop;
    if (id === "storage") return here;
    if (id === "plans") return here && answers.desktop?.value === DESKTOP_ON && usesPlan(answers);
    if (id === "model") return model;
    // Setup used to begin with the island: whoever has seen it there isn't shown it twice.
    if (id === "talk") return !("island" in answers);
    // The Add sheet is a wide one: on a phone the Library's own button says enough.
    if (id === "add") return !phone;
    return true;
  });
}

/** Steps an older Setup may have saved, resumed at the one that asks the same now. */
const OLDER: Record<string, SetupStepId> = {
  welcome: "hello",
  // The island was the second step; it comes later now, so what followed it is next.
  island: "brief",
  look: "brief",
  changes: "brief",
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

/** Where to go on: the step saved, or the next one there is when it doesn't apply here. */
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
  talk: null,
  brief: { path: "/home", light: "setup.morning" },
  library: { path: "/library", light: "Spaces" },
  work: { path: "/library", light: "Works" },
  // What another AI knows is brought in where it is kept.
  ai: { path: "/profile" },
  permissions: { path: "/settings/permissions", light: "How freely an AI works for you" },
  desktop: { path: "/connections/computers", light: "devices.pair" },
  accounts: { path: "/connections", light: "Your connections" },
  add: { path: "/library" },
  storage: { path: "/connections/settings", light: "storage" },
  finish: null,
  computer: null,
  folders: { path: "/connections/computers", light: "Add a folder or file" },
  plans: { path: "/connections/computers" },
  model: { path: "/connections/computers" },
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

/** The two words everything else hangs on, said the same way everywhere (kinds.tsx, page-guide.tsx). */
export const WHAT_A_SPACE_IS = "A space keeps something long-term together: a subject, a club, your university applications.";
export const WHAT_A_WORK_IS = "A work is one thing you finish: an essay, a test, a trip.";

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
            `This is your **Library**, and these are your **spaces**. ${WHAT_A_SPACE_IS}`,
            "Each of your classes gets one, with its files and its tasks from ManageBac.",
            PICTURE,
            "**Which classes are yours this year?**",
          )
        : join(
            `This is your **Library**. It's made of **spaces**. ${WHAT_A_SPACE_IS}`,
            PICTURE,
            "**Shall we make a few?**",
          );
    case "work":
      return join(
        `Inside or beside them there are **works**. ${WHAT_A_WORK_IS} What you need for it comes together there.`,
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
    case "permissions":
      return join(
        "I can do a lot by myself: write, edit, plan your week. These are your **permissions**, for me and for any other AI you connect.",
        "Whatever you choose, email and invitations wait for you to press Send, and no AI can change this or delete your account.",
        "**How freely should I work?**",
      );
    case "plans":
      return "Do you use **ChatGPT** or **Claude**? Connect your plan and I'll think with the model you choose.";
    case "model":
      return join("Last one. This is **who answers and who helps**. It's filled in already, and each one follows its newest version.", "**Is that right for you?** You can change it any time in Settings, and for one chat from the island.");
    case "storage":
      return context.answers.desktop?.value === DESKTOP_ON
        ? join("With Spectra on this computer, your work can live right here.", whereItLives("one"), "**Where should I keep it?**")
        : "Spectra for desktop is still on its way. Open the file you downloaded and sign in there. I'll notice, and we go on from here.";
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
      if (context.school) return { text: value ? "They're coming in now, with their tasks. It goes on while we do the rest." : "No classes, then. You can pick them in School any time." };
      return value ? { text: "There they are. What belongs to each goes in by itself." } : { text: "Fine. I'll suggest some once I know your things." };
    case "ai":
      return value.endsWith(":brought") ? { text: "I'm reading it now. By the time we're done, what's in it will be ready." } : null;
    case "permissions":
      return { text: value === "careful" ? "Then I'll show you every change first." : value === "full" ? "Full access, then. You can take it back here at any time." : "Good. I'll get on with things, and stop where it matters." };
    case "model":
      return { text: "Good. That's how we work from now on." };
    case "desktop":
      return value === DESKTOP_COMING ? { text: "Open it once it's downloaded. We can go on meanwhile." } : value ? { text: "Good. They're joined." } : null;
    case "accounts":
      return value ? { text: "They're coming in while we go on." } : null;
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
