import type { IconName } from "@/components/icons";
import { spectraBus } from "../events";
import type { Gain, Milestone } from "../../../../shared/first-run";

export { GAINS, MOMENTS, isMilestone, type Gain, type Milestone, type Moment } from "../../../../shared/first-run";

/*
 * First run (docs/workspace/08-first-run.md), as plain data and rules: what
 * each gained ability unlocks (New for you), what the Finish setup card asks
 * for, and which open hint is due. The mounts and cards read these; nothing
 * here touches React.
 */

/** What Convex says the person has gained (convex/firstRun.ts, `status`). */
export type FirstRunStatus = {
  desktop: { platform: string; name: string } | null;
  providers: Partial<Record<"google" | "microsoft" | "notion", string>>;
  school: boolean;
  shared: boolean;
  leads: { workspaceId: string; title: string; sent: boolean; assigned: boolean } | null;
};

/** Says a first-time moment happened; FirstRunMount counts it once. */
export function reach(milestone: Milestone) {
  spectraBus.emit("firstRun.reached", { milestone });
}

export type ShowMe = { label: string; href: string };

export type NewForYouCard = {
  gain: Gain;
  glyph: IconName;
  title: string;
  line: string;
  /** The App Map page where the ability lives: the card shows there too, smaller. */
  page: string;
  show: readonly ShowMe[];
};

const addFrom = (connectionId: string | undefined) => (connectionId ? `/library?add=${encodeURIComponent(`cloud:${connectionId}`)}` : "/library");

/** The card for an ability, worded from what the person actually has. */
export function newForYouCard(gain: Gain, status: FirstRunStatus): NewForYouCard {
  switch (gain) {
    case "desktop":
      return {
        gain,
        glyph: "devices",
        title: "Spectra for desktop is paired",
        line: "Folders on this computer, Word, Excel and PowerPoint files, and your own AI subscriptions",
        page: "devices",
        show: [
          { label: "Sync a folder", href: "/library?add=device" },
          { label: "Use your own AI", href: "/connections/computers" },
        ],
      };
    case "google":
      return {
        gain,
        glyph: "google",
        title: "Google is connected",
        line: "Drive files, Google Calendar, Google Tasks, and sending from Gmail",
        page: "connections.accounts",
        show: [
          { label: "Add from Drive", href: addFrom(status.providers.google) },
          { label: "See your calendar", href: "/calendar" },
        ],
      };
    case "microsoft":
      return {
        gain,
        glyph: "microsoft",
        title: "Microsoft is connected",
        line: "OneDrive, Outlook mail and calendar, and To Do",
        page: "connections.accounts",
        show: [
          { label: "Open Mail", href: "/mail" },
          { label: "Add from OneDrive", href: addFrom(status.providers.microsoft) },
        ],
      };
    case "notion":
      return {
        gain,
        glyph: "notion",
        title: "Notion is connected",
        line: "Your Notion pages, synced both ways",
        page: "connections.accounts",
        show: [{ label: "Add Notion pages", href: addFrom(status.providers.notion) }],
      };
    case "school":
      return {
        gain,
        glyph: "school",
        title: "Your school joined Spectra",
        line: "Your classes, lessons and ManageBac tasks",
        page: "school",
        show: [{ label: "See your timetable", href: "/calendar?view=timetable" }],
      };
    case "shared":
      return {
        gain,
        glyph: "share",
        title: "Someone sent you something",
        line: "Things people send you are in Shared with me",
        page: "library",
        show: [{ label: "Open it", href: "/library?view=shared" }],
      };
    case "leader":
      return {
        gain,
        glyph: "people",
        title: status.leads ? `You lead ${status.leads.title}` : "You lead a class",
        line: "You can create assignments and send things to everyone in it",
        page: "workspace",
        show: [{ label: "Create an assignment", href: status.leads ? `/workspace/${encodeURIComponent(status.leads.workspaceId)}` : "/library" }],
      };
  }
}

/** Every ability the person has now, in the order the cards are shown. */
export function gainsOf(status: FirstRunStatus): Gain[] {
  const gains: Gain[] = [];
  if (status.desktop) gains.push("desktop");
  if (status.providers.google) gains.push("google");
  if (status.providers.microsoft) gains.push("microsoft");
  if (status.providers.notion) gains.push("notion");
  if (status.school) gains.push("school");
  if (status.shared) gains.push("shared");
  if (status.leads) gains.push("leader");
  return gains;
}

/** The cards due now: gained, and not yet put away. */
export function newForYouDue(status: FirstRunStatus | null | undefined, seen: readonly string[]): NewForYouCard[] {
  if (!status) return [];
  return gainsOf(status)
    .filter((gain) => !seen.includes(gain))
    .map((gain) => newForYouCard(gain, status));
}

export type FinishItemId = "add" | "make" | "desktop" | "island" | "passport" | "send" | "assign";

export type FinishItem = {
  id: FinishItemId;
  title: string;
  glyph: IconName;
  done: boolean;
  href: string;
  /** Played on arrival: Spectra's cursor does the item's first step there. */
  show?: string;
};

/** Windows and macOS get the desktop app; a Chromebook, iPad or phone does not. */
export function desktopCapable(userAgent: string) {
  if (/CrOS|iPhone|iPad|Android|Mobile/i.test(userAgent)) return false;
  return /Windows|Macintosh|Mac OS X/i.test(userAgent);
}

/**
 * The Finish setup card's items (08, "Finish setup"): only those that apply,
 * each done when what it asks for is true.
 */
export function finishItems(input: {
  status: FirstRunStatus | null | undefined;
  reached: readonly string[];
  desktopCapable: boolean;
}): FinishItem[] {
  const { status, reached } = input;
  const items: FinishItem[] = [
    { id: "add", title: "Add your first files", glyph: "upload", done: reached.includes("first_add"), href: "/library", show: "library.import" },
    { id: "make", title: "Make something", glyph: "add", done: reached.includes("first_new"), href: "/library", show: "work.create" },
  ];
  if (input.desktopCapable || status?.desktop)
    items.push({ id: "desktop", title: "Install Spectra for desktop", glyph: "devices", done: Boolean(status?.desktop) || reached.includes("desktop_paired"), href: "/connections/computers", show: "devices.pair" });
  items.push(
    { id: "island", title: "Try the island", glyph: "send", done: reached.includes("first_island_message"), href: "/home", show: "conversation.send" },
    { id: "passport", title: "Bring your memory", glyph: "memory", done: reached.includes("passport_stamped"), href: "/profile#passport" },
  );
  if (status?.leads) {
    // Both start from an artifact: its Share sends a copy to the class, its menu sets an assignment.
    items.push(
      { id: "send", title: "Send something to a class", glyph: "share", done: status.leads.sent, href: "/library?view=recent" },
      { id: "assign", title: "Create an assignment", glyph: "task", done: status.leads.assigned, href: "/library?view=recent" },
    );
  }
  return items;
}

/** A first message for the island, made from what was added in setup (08, screen 5). */
export function firstMessage(input: { school: boolean; leader: boolean; files: boolean; calendar: boolean; className?: string | null }) {
  if (input.leader) return input.className ? `Make a quiz for ${input.className} from my notes` : "Make a quiz for my class from my notes";
  if (input.school) return "What's due this week?";
  if (input.files) return input.className ? `What's in my ${input.className} folder?` : "What did I add today?";
  if (input.calendar) return "What do I have tomorrow?";
  return "Help me plan my week";
}

/** Visits to a page while its hint was due, after which it stops appearing. */
export const HINT_GIVE_UP = 3;
/** How still the page must be before a hint opens. */
export const HINT_SETTLE_MS = 1_500;

/**
 * The hint due on a page: the first of its hints not used, not closed, and
 * not ignored three times. Inline hints are shown by their own control.
 */
export function hintDue<T extends { command: string; inline?: boolean }>(hints: readonly T[] | undefined, done: readonly string[], visits: Readonly<Record<string, number>>): T | null {
  for (const hint of hints ?? []) {
    if (hint.inline) continue;
    if (done.includes(hint.command) || (visits[hint.command] ?? 0) >= HINT_GIVE_UP) continue;
    return hint;
  }
  return null;
}
