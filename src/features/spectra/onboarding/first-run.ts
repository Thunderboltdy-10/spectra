import type { IconName } from "@/components/icons";
import { spectraBus } from "../events";
import type { Gain, Milestone } from "../../../../shared/first-run";

export { GAINS, MOMENTS, isMilestone, type Gain, type Milestone, type Moment } from "../../../../shared/first-run";

/*
 * First run (docs/workspace/08-first-run.md), as plain data and rules: what
 * each gained ability unlocks (New for you) and its first-time moments. The
 * mounts and cards read these; nothing here touches React.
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

/** How still the page must be before a tip opens. */
export const HINT_SETTLE_MS = 1_500;
