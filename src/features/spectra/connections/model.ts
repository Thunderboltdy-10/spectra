import type { IconName } from "@/components/icons/glyphs";
import type { SyncState } from "../sync/states";
import type { Ability, AbilityState, CloudConnection, CloudProvider } from "../connectors/cloud-links";

/*
 * Connections, as plain data (docs/workspace/03-connections.md): what each
 * node on the map looks like, the one sentence that says how things are, and
 * which pages each connection feeds. The page draws these; tests read them.
 */

/** A line's look: the six states, and `unused` for a connection with nothing in use yet (dashed). */
export type LineState = SyncState | "unused";

export type AccountOverview = CloudConnection & {
  email?: string;
  folders: number;
  files: number;
  needsYou: number;
  linked: number;
  syncing: number;
  paused: number;
  syncedAt?: number;
};

export type ComputerSource = { key: string; kind: "computer"; name: string; state: SyncState; why?: string; folders: number; files: number };

export type SchoolCard = {
  status: string;
  running: boolean;
  failed: boolean;
  updatedAt?: number;
  classes: number;
  toReview: number;
};

export type Chip = { ability: Ability; state: AbilityState };

export type MapNode = {
  id: string;
  side: "left" | "right" | "bottom";
  name: string;
  /** The line under the name: the account's email, a computer's folders. */
  detail?: string;
  glyph: IconName;
  /** A CSS colour for its tile and line. */
  tint: string;
  line: LineState;
  /** One plain sentence, shown on hover. */
  sentence: string;
  href: string;
  chips: Chip[];
  /** The connection behind it, for accounts. */
  connectionId?: string;
  provider?: CloudProvider;
};

export const PROVIDER_GLYPH: Record<CloudProvider, IconName> = { google: "google", microsoft: "microsoft", notion: "notion" };

export const ABILITY_LOOK: Record<Ability, { glyph: IconName; word: string; permission: string }> = {
  files: { glyph: "folder", word: "Files", permission: "See and change files you choose" },
  calendar: { glyph: "calendar", word: "Calendar", permission: "See and change your calendars" },
  mail: { glyph: "mail", word: "Mail", permission: "Read your email and send it for you" },
  tasks: { glyph: "task", word: "Tasks", permission: "See and change your task lists" },
};

/** What an ability lets Spectra do with this provider, in its own words: Google's mail permission only sends. */
export function abilityPermission(provider: CloudProvider | undefined, ability: Ability) {
  if (provider === "notion") return "See and change the pages you share";
  if (provider === "google" && ability === "mail") return "Send email from your Gmail. Spectra can't read your inbox.";
  if (provider === "google" && ability === "files") return "Open and save the Drive files you pick";
  if (provider === "microsoft" && ability === "mail") return "Read your Outlook mail and send it for you";
  return ABILITY_LOOK[ability].permission;
}

/** Words for what Notion's one ability is: pages, not files. */
export function abilityWord(provider: CloudProvider | undefined, ability: Ability) {
  return provider === "notion" && ability === "files" ? "Pages" : ABILITY_LOOK[ability].word;
}

export const hueOf = (colour: string | undefined, fallback = "var(--text-secondary)") => (colour ? `var(--hue-${colour})` : fallback);

export function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

export function ago(at: number, now = Date.now()) {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return days === 1 ? "yesterday" : `${days} days ago`;
  return `on ${new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
}

function at(time: number) {
  return new Date(time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** How one account's line looks. Order matters: the most pressing state wins. */
export function accountLine(account: AccountOverview): LineState {
  if (account.state !== "active") return "no-access";
  if (account.needsYou > 0 || account.errorCode) return "needs-you";
  if (account.waitingUntil) return "waiting";
  if (account.linked > 0 && account.paused >= account.linked) return "paused";
  if (account.syncing > 0) return "syncing";
  if (account.linked === 0) return "unused";
  return "synced";
}

export function accountSentence(account: AccountOverview, now = Date.now()): string {
  const name = account.nickname;
  switch (accountLine(account)) {
    case "no-access":
      return `${name} signed out. Sign in again to keep syncing.`;
    case "needs-you":
      return account.needsYou ? `${plural(account.needsYou, "file")} from ${name} need${account.needsYou === 1 ? "s" : ""} you.` : `Spectra couldn't reach ${name} last time.`;
    case "waiting":
      return `${name} rests until ${at(account.waitingUntil!)}, then syncs again.`;
    case "paused":
      return `Syncing with ${name} is paused.`;
    case "syncing":
      return `Syncing ${plural(account.syncing, "file")} with ${name}.`;
    case "unused":
      return `${name} is connected. Nothing comes from it yet.`;
    default:
      return account.syncedAt ? `Everything from ${name} synced ${ago(account.syncedAt, now)}.` : `Everything from ${name} is synced.`;
  }
}

/** How the account syncs, as a pill's few words and its tone: "Synced 2 days ago", "Signed out". */
export function accountStatus(account: AccountOverview, now = Date.now()): { text: string; tone: "good" | "busy" | "warn" | "quiet" } {
  switch (accountLine(account)) {
    case "no-access":
      return { text: "Signed out", tone: "warn" };
    case "needs-you":
      return account.needsYou ? { text: `${plural(account.needsYou, "file")} need${account.needsYou === 1 ? "s" : ""} you`, tone: "warn" } : { text: "Couldn't reach it", tone: "warn" };
    case "waiting":
      return { text: `Resting until ${at(account.waitingUntil!)}`, tone: "quiet" };
    case "paused":
      return { text: "Paused", tone: "quiet" };
    case "syncing":
      return { text: `Syncing ${plural(account.syncing, "file")}`, tone: "busy" };
    case "unused":
      return { text: "Connected", tone: "quiet" };
    default:
      return { text: account.syncedAt ? `Synced ${ago(account.syncedAt, now)}` : "In sync", tone: "good" };
  }
}

export function accountDetail(account: AccountOverview) {
  const parts = [account.folders ? plural(account.folders, "folder") : "", account.files ? plural(account.files, "file") : ""].filter(Boolean);
  return parts.length ? parts.join(", ") : account.email ?? account.label;
}

/**
 * Where a connection opens, by its key: a computer is a card on Computers,
 * an account and the school open in their row on Connections.
 */
export function connectionHref(key: string) {
  if (key === "school") return "/connections?open=school";
  if (key.startsWith("cloud:")) return `/connections?open=${encodeURIComponent(key.slice("cloud:".length))}`;
  if (key.startsWith("computer:")) {
    const id = key.slice("computer:".length);
    return id && id !== "this" ? `/connections/computers?device=${encodeURIComponent(id)}` : "/connections/computers";
  }
  return "/connections";
}

export function accountNode(account: AccountOverview, now = Date.now()): MapNode {
  return {
    id: `account:${account._id}`,
    side: "right",
    name: account.nickname,
    detail: accountDetail(account),
    glyph: PROVIDER_GLYPH[account.provider],
    tint: hueOf(account.colour, "var(--accent)"),
    line: accountLine(account),
    sentence: accountSentence(account, now),
    href: connectionHref(`cloud:${account._id}`),
    chips: (Object.entries(account.abilities) as Array<[Ability, AbilityState]>)
      .filter(([ability]) => account.provider !== "notion" || ability === "files")
      .map(([ability, state]) => ({ ability, state })),
    connectionId: account._id,
    provider: account.provider,
  };
}

export function computerNode(computer: ComputerSource): MapNode {
  const line: LineState = computer.state === "synced" && !computer.folders && !computer.files ? "unused" : computer.state;
  const sentence =
    computer.why ??
    (line === "unused" ? `${computer.name} is connected. No folder syncs yet.` : line === "synced" ? `Everything on ${computer.name} is synced.` : `${computer.name}: ${line.replace("-", " ")}.`);
  return {
    id: computer.key,
    side: "left",
    name: computer.name,
    detail: computer.folders || computer.files ? [computer.folders ? plural(computer.folders, "folder") : "", computer.files ? plural(computer.files, "file") : ""].filter(Boolean).join(", ") : "No folders yet",
    glyph: "computer",
    tint: "var(--accent-cyan)",
    line,
    sentence,
    href: connectionHref(computer.key),
    chips: [],
  };
}

export function schoolLine(card: SchoolCard): LineState {
  if (card.status === "disconnected" || card.status === "blocked") return "no-access";
  if (card.failed || card.toReview > 0 || card.status === "degraded") return "needs-you";
  if (card.running || card.status === "validating") return "syncing";
  return "synced";
}

export function schoolNode(card: SchoolCard, now = Date.now()): MapNode {
  const line = schoolLine(card);
  const sentence =
    line === "needs-you"
      ? card.toReview
        ? `${plural(card.toReview, "change")} from ManageBac to look at.`
        : "ManageBac didn't answer last time."
      : line === "syncing"
        ? "Getting the latest from ManageBac."
        : line === "no-access"
          ? "Your school's ManageBac isn't reachable right now."
          : card.updatedAt
            ? `ManageBac updated ${ago(card.updatedAt, now)}.`
            : "ManageBac is connected by your school.";
  return {
    id: "school",
    side: "bottom",
    name: "School",
    detail: card.classes ? `ManageBac · ${plural(card.classes, "class", "classes")}` : "ManageBac",
    glyph: "school",
    tint: "var(--ink-violet)",
    line,
    sentence,
    href: connectionHref("school"),
    chips: [],
  };
}

const PRESSING: LineState[] = ["no-access", "needs-you", "waiting", "paused", "syncing"];

/** The one sentence under the map: "Everything is synced", "Notion needs you". */
export function stateSentence(nodes: MapNode[]): string {
  if (!nodes.length) return "Nothing is connected yet.";
  for (const state of PRESSING) {
    const hit = nodes.filter((node) => node.line === state);
    if (!hit.length) continue;
    // One connection says its own reason, which names the fix.
    if (hit.length === 1 && hit[0]!.sentence && state !== "syncing") return hit[0]!.sentence;
    const who = hit.length === 1 ? hit[0]!.name : `${hit.length} connections`;
    const many = hit.length > 1;
    if (state === "no-access") return `${who} ${many ? "are" : "is"} signed out.`;
    if (state === "needs-you") return `${who} need${many ? "" : "s"} you.`;
    if (state === "waiting") return `${who} ${many ? "are" : "is"} off for now. ${many ? "They catch" : "It catches"} up when back.`;
    if (state === "paused") return `${who} ${many ? "are" : "is"} paused.`;
    return many ? "Syncing now." : `Syncing with ${who}.`;
  }
  return nodes.every((node) => node.line === "unused") ? "Connected. Nothing syncs yet." : "Everything is synced.";
}

/** The prism's mood for the whole map. */
export function prismOptics(nodes: MapNode[]): "dormant" | "working" | "waiting" | "completed" | "failed" {
  if (!nodes.length) return "dormant";
  if (nodes.some((node) => node.line === "no-access" || node.line === "needs-you")) return "waiting";
  if (nodes.some((node) => node.line === "syncing")) return "working";
  return "completed";
}

export type UsedInTile = {
  id: "library" | "calendar" | "mail" | "tasks";
  title: string;
  glyph: IconName;
  href: string | null;
  feeds: Array<{ id: string; glyph: IconName; tint: string; name: string }>;
  line: string;
};

/** Which connections feed the Library, Calendar, Mail and Tasks (03, "Used in"). */
export function usedIn(accounts: AccountOverview[], computers: ComputerSource[], hrefs: Partial<Record<UsedInTile["id"], string>>): UsedInTile[] {
  const live = accounts.filter((account) => account.state === "active");
  const by = (ability: Ability) => live.filter((account) => account.abilities[ability] === "on");
  const feed = (account: AccountOverview) => ({ id: account._id, glyph: PROVIDER_GLYPH[account.provider], tint: hueOf(account.colour, "var(--accent)"), name: account.nickname });
  const libraryFeeds = [
    ...computers.map((computer) => ({ id: computer.key, glyph: "computer" as IconName, tint: "var(--accent-cyan)", name: computer.name })),
    ...by("files").map(feed),
  ];
  const tile = (id: UsedInTile["id"], title: string, glyph: IconName, ability: Ability, noun: string): UsedInTile => {
    const on = by(ability);
    const feeds = on.map(feed);
    // Gmail only sends from Spectra; Outlook also brings the inbox in.
    const verb = ability === "mail" && on.every((account) => account.provider === "google") ? (on.length === 1 ? "sends" : "send") : on.length === 1 ? "brings" : "bring";
    const could = live.filter((account) => account.provider !== "notion" && account.abilities[ability] === "off");
    const none = could.length
      ? `Switch on ${title} for ${could[0]!.nickname} to use it here`
      : `Connect Google or Microsoft to use your ${noun} here`;
    return {
      id,
      title,
      glyph,
      href: hrefs[id] ?? null,
      feeds,
      line: feeds.length ? `${feeds.length === 1 ? feeds[0]!.name : plural(feeds.length, "account")} ${verb} your ${noun}` : none,
    };
  };
  return [
    {
      id: "library",
      title: "Library",
      glyph: "library",
      href: hrefs.library ?? "/library",
      feeds: libraryFeeds,
      line: libraryFeeds.length
        ? `${plural(libraryFeeds.length, "connection")} bring${libraryFeeds.length === 1 ? "s" : ""} files`
        : "Connect a computer or an account to bring files in",
    },
    tile("calendar", "Calendar", "calendar", "calendar", "calendar"),
    tile("mail", "Mail", "mail", "mail", "mail"),
    tile("tasks", "Tasks", "task", "tasks", "task lists"),
  ];
}

export type Corner = { cos: number; sin: number; face: "left" | "right" | "middle" };

/**
 * Where the i-th of n nodes sits around the prism: corners of a regular
 * polygon, from the left, clockwise over the top. Which way its card faces
 * follows the corner: towards the prism from either side, centred above or below.
 */
export function polygonCorner(index: number, count: number): Corner {
  const angle = Math.PI + (index * 2 * Math.PI) / Math.max(1, count);
  const cos = Math.round(Math.cos(angle) * 1000) / 1000;
  const sin = Math.round(Math.sin(angle) * 1000) / 1000;
  return { cos, sin, face: cos < -0.3 ? "left" : cos > 0.3 ? "right" : "middle" };
}
