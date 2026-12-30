/*
 * What an AI may do, decided in one place (docs/workspace/07-ai.md, "Permissions").
 *
 * Spectra's own AI, Codex, Claude, their helpers, schedules, background work and
 * ChatGPT or Claude through /api/assistants all come here with an action and the
 * person's choice, and get one of three answers before anything runs: allow, ask,
 * or refuse. The server's run loop, Convex and Spectra for desktop use the same
 * table; the desktop app's half is `bridge-core/src/code/judge.rs`, which reads the
 * real command and answers with the same rows.
 *
 * Plain data and plain functions: nothing here imports React, Convex or a server.
 */

export const PROFILES = ["careful", "balanced", "full"] as const;
export type Profile = (typeof PROFILES)[number];
export const DEFAULT_PROFILE: Profile = "balanced";

/** What the person can say about one kind of action. */
export type RowAnswer = "allow" | "ask" | "off";
export type Decision = "allow" | "ask" | "refuse";

export const PERMISSION_ROWS = [
  "library", "calendar", "mail", "connections", "desktop", "settings",
  "publish", "delete",
  "project", "project_delete", "outside", "keys", "computer",
] as const;
export type PermissionRow = (typeof PERMISSION_ROWS)[number];

type RowAbout = {
  group: "spectra" | "others" | "code";
  /** Its name, on the page and in the middle of a sentence ("asks before …"). */
  label: string;
  about: string;
  careful: RowAnswer;
  balanced: RowAnswer;
  /** Only full access opens it: no single choice does. */
  onlyFull?: true;
  /** What "off" means here, when it also stops reading. */
  reads?: true;
};

/** Full access answers every row with "allow". */
export const ROWS: Record<PermissionRow, RowAbout> = {
  library: { group: "spectra", label: "Library", about: "Making, editing, moving and organising artifacts, folders and spaces.", careful: "ask", balanced: "allow", reads: true },
  calendar: { group: "spectra", label: "Calendar and tasks", about: "Events, tasks and schedules.", careful: "ask", balanced: "allow", reads: true },
  mail: { group: "spectra", label: "Mail", about: "Writing drafts and putting email in order.", careful: "ask", balanced: "allow", reads: true },
  connections: { group: "spectra", label: "Connections and school", about: "Connecting computers, your connected drives, and what comes from ManageBac.", careful: "ask", balanced: "allow", reads: true },
  desktop: { group: "spectra", label: "Files in your synced folders", about: "Saving Spectra's changes to files on your computers.", careful: "ask", balanced: "allow", reads: true },
  settings: { group: "spectra", label: "Spectra's settings", about: "How Spectra looks and works. Never what is on this page.", careful: "ask", balanced: "allow" },
  publish: { group: "others", label: "Sharing and publishing", about: "Who can open something, public links, publishing, and what lasts on GitHub, like a merge.", careful: "ask", balanced: "ask" },
  delete: { group: "others", label: "Deleting for good", about: "What can't be brought back from the Trash, removing pages, and ending a sync.", careful: "ask", balanced: "ask" },
  project: { group: "code", label: "Working in a project", about: "Changing files, running commands, building and testing inside the project's folder.", careful: "ask", balanced: "allow" },
  project_delete: { group: "code", label: "Deleting files it didn't make", about: "And throwing changes away with git.", careful: "ask", balanced: "ask" },
  outside: { group: "code", label: "Outside the project's folder", about: "Reading or changing other folders, installing programs, ending ones it didn't start, and what Spectra can't tell for certain.", careful: "ask", balanced: "ask" },
  keys: { group: "code", label: "Passwords and keys", about: "Files like .env, and what this computer keeps signed in.", careful: "ask", balanced: "ask" },
  computer: { group: "code", label: "The computer itself", about: "Administrator rights, system settings, and running something straight from the internet.", careful: "off", balanced: "off", onlyFull: true },
};

export const ROW_GROUPS: ReadonlyArray<{ id: RowAbout["group"]; title: string; about: string }> = [
  { id: "spectra", title: "In Spectra", about: "Every change here can be undone. Off means it neither reads nor changes it." },
  { id: "others", title: "Beyond you, or for good", about: "What other people can see, and what can't be brought back." },
  { id: "code", title: "Code on your computer", about: "What Codex and Claude may do in a code project." },
];

/**
 * What no choice opens. Held: it is made ready and waits for the person's own
 * press. Blocked: refused before it runs, also with full access.
 */
export const FIXED = {
  send: { is: "held", label: "Email, invitations and anything sent to people", about: "Written as a draft. It goes when you press Send." },
  hand_in: { is: "held", label: "Handing in work", about: "Only you hand in." },
  own_permissions: { is: "blocked", label: "These permissions", about: "No AI can change what it may do, in any way." },
  account: { is: "blocked", label: "Deleting your account", about: "Nor sign you out, or change how you sign in." },
} as const satisfies Record<string, { is: "held" | "blocked"; label: string; about: string }>;
export type FixedAction = keyof typeof FIXED;

export type PermissionAction = PermissionRow | FixedAction;

/** A choice as the engine reads it: an answer for every row. `full` opens the computer to a coding agent. */
export type Permissions = { profile: Profile; rows: Record<PermissionRow, RowAnswer>; /** The choice couldn't be read just now: nothing goes ahead, and nobody said no. */ unread?: true };

/** Nothing is known about what they chose, so nothing of theirs is read or changed. */
export const unreadPermissions = (): Permissions => ({ profile: "careful", rows: Object.fromEntries(PERMISSION_ROWS.map((row) => [row, "off"])) as Record<PermissionRow, RowAnswer>, unread: true });
export const NOT_CHECKED = "Not done: Spectra couldn't check just now whether the user allows this. They did not say no. Go on with what needs no permission, say in one sentence that it couldn't be checked, and offer to try again.";

const WIDTH: Record<RowAnswer, number> = { off: 0, ask: 1, allow: 2 };
const less = (a: RowAnswer, b: RowAnswer) => (WIDTH[a] <= WIDTH[b] ? a : b);
const has = <T extends string>(all: readonly T[], value: unknown): value is T => typeof value === "string" && (all as readonly string[]).includes(value);

export const isProfile = (value: unknown): value is Profile => has(PROFILES, value);
export const isRow = (value: unknown): value is PermissionRow => has(PERMISSION_ROWS, value);
export const isRowAnswer = (value: unknown): value is RowAnswer => value === "allow" || value === "ask" || value === "off";

export function answersOf(profile: Profile): Record<PermissionRow, RowAnswer> {
  return Object.fromEntries(PERMISSION_ROWS.map((row) => [row, profile === "full" ? "allow" : ROWS[row][profile]])) as Record<PermissionRow, RowAnswer>;
}

export const permissionsFor = (profile: Profile): Permissions => ({ profile, rows: answersOf(profile) });

/* ----------------------------------------------------------- What is stored */

export type RowChoice = { row: PermissionRow; answer: RowAnswer };
/** The part of the `ai` preferences that holds the choice. */
export type StoredPermissions = { permissionProfile: Profile; permissionRows: RowChoice[]; permissionAskFirst: never[]; permissionReadOff: never[] };

/**
 * Reads the stored choice, in any shape. Nothing stored is Balanced. A profile
 * this version doesn't know is Careful. The two older lists ("Ask before
 * changes", "Don't read") only ever narrow, so nobody has more than they chose.
 */
export function readPermissions(ai: unknown): Permissions {
  const stored = ai && typeof ai === "object" && !Array.isArray(ai) ? (ai as Record<string, unknown>) : {};
  const said = stored.permissionProfile;
  const profile: Profile = said === undefined || said === null ? DEFAULT_PROFILE : isProfile(said) ? said : "careful";
  const rows = answersOf(profile);
  for (const entry of Array.isArray(stored.permissionRows) ? stored.permissionRows : []) {
    const { row, answer } = (entry ?? {}) as Partial<RowChoice>;
    if (!isRow(row) || !isRowAnswer(answer)) continue;
    rows[row] = ROWS[row].onlyFull ? less(rows[row], answer) : answer;
  }
  const older = (value: unknown, answer: RowAnswer) => {
    for (const row of Array.isArray(value) ? value : []) if (isRow(row) && ROWS[row].reads) rows[row] = less(rows[row], answer);
  };
  older(stored.permissionAskFirst, "ask");
  older(stored.permissionReadOff, "off");
  return { profile, rows };
}

/** The rows that differ from the profile they started from: any makes it Custom. */
export function changedRows({ profile, rows }: Permissions): RowChoice[] {
  const plain = answersOf(profile);
  return PERMISSION_ROWS.filter((row) => rows[row] !== plain[row]).map((row) => ({ row, answer: rows[row] }));
}

/** The profile whose answers these are, or null for a choice of one's own. */
export function profileShown(permissions: Permissions): Profile | null {
  return changedRows(permissions).length ? null : permissions.profile;
}

export function storeProfile(profile: Profile): StoredPermissions {
  return { permissionProfile: profile, permissionRows: [], permissionAskFirst: [], permissionReadOff: [] };
}

/** One row changed by the person. The older lists end here: what they said is in the rows now. */
export function storeRow(now: Permissions, row: PermissionRow, answer: RowAnswer): StoredPermissions {
  const rows = { ...now.rows, [row]: ROWS[row].onlyFull && now.profile !== "full" ? now.rows[row] : answer };
  return { ...storeProfile(now.profile), permissionRows: changedRows({ profile: now.profile, rows }) };
}

/* ----------------------------------------------------------------- Deciding */

/**
 * The one decision. `reading`: it only looks. A held action always asks, and the
 * person's own yes to that very action is the only thing that lets it go.
 */
export function decide(action: PermissionAction, permissions: Permissions, { reading = false }: { reading?: boolean } = {}): Decision {
  if (action in FIXED) return FIXED[action as FixedAction].is === "held" ? "ask" : "refuse";
  // An action nobody put in the table is never let through by accident.
  const answer = isRow(action) ? permissions.rows[action] : undefined;
  if (!answer) return "refuse";
  if (answer === "off") return "refuse";
  return reading ? "allow" : answer;
}

export const isHeld = (action: PermissionAction) => action in FIXED && FIXED[action as FixedAction].is === "held";

/** The least of both, row by row: a helper never has more than whoever asked it, and a thread never more than the person's general choice. */
export function narrower(a: Permissions, b: Permissions): Permissions {
  const profile = PROFILES[Math.min(PROFILES.indexOf(a.profile), PROFILES.indexOf(b.profile))]!;
  return { profile, rows: Object.fromEntries(PERMISSION_ROWS.map((row) => [row, less(a.rows[row], b.rows[row])])) as Permissions["rows"], ...(a.unread || b.unread ? { unread: true as const } : {}) };
}

/* ----------------------------------------------------- A project or a thread */

/** How Spectra for desktop has always been told; `edits` is Balanced. `plan` changes nothing at all. */
export type WorkMode = "ask" | "edits" | "plan";

/** What a thread or project adds to the general choice: nothing, unless it is narrower. */
export function forMode(general: Permissions, mode: WorkMode | undefined): Permissions {
  return mode === "ask" ? narrower(general, permissionsFor("careful")) : general;
}

/** The mode a project really works in: the narrower of what it chose and the general choice. */
export function modeFor(general: Permissions, own: WorkMode | undefined): WorkMode {
  if (own === "plan") return "plan";
  return own === "ask" || general.profile === "careful" ? "ask" : "edits";
}

/** What Spectra for desktop needs of the choice, for a coding agent on that computer. */
export type CodeRow = Extract<PermissionRow, "project" | "project_delete" | "outside" | "keys" | "computer" | "publish">;
export const CODE_ROWS: readonly CodeRow[] = ["project", "project_delete", "outside", "keys", "computer", "publish"];
export type CodePermissions = { full: boolean; rows: Record<CodeRow, RowAnswer> };

export function forCode(permissions: Permissions): CodePermissions {
  return { full: permissions.profile === "full", rows: Object.fromEntries(CODE_ROWS.map((row) => [row, permissions.rows[row]])) as CodePermissions["rows"] };
}

/** Something in it is wider than Balanced, so a computer keeps to Balanced until the person agrees in the desktop app's own window there. */
export function needsYesOnComputer(permissions: Permissions): boolean {
  const usual = answersOf("balanced");
  return CODE_ROWS.some((row) => WIDTH[permissions.rows[row]] > WIDTH[usual[row]]);
}

/* ------------------------------------------------------------------- Words */

export const PROFILE_WORDS: Record<Profile, { label: string; note: string; goes: string; asks: string; never: string }> = {
  careful: {
    label: "Careful",
    note: "You see every change first",
    goes: "Reads and answers by itself",
    asks: "Asks before it changes, sends or deletes anything",
    never: "Can't change the computer itself, like its settings",
  },
  balanced: {
    label: "Balanced",
    note: "Works by itself, stops where it matters",
    goes: "Makes, edits and organises by itself, with undo",
    asks: "Asks before sharing, publishing, deleting for good, or leaving a project's folder",
    never: "Can't change the computer itself, like its settings",
  },
  full: {
    label: "Full access",
    note: "Nothing is asked or stopped",
    goes: "Does everything by itself, deleting and publishing too",
    asks: "Email and invitations still wait for you to press Send",
    never: "Codex and Claude can do anything on your computer that you can",
  },
};

export const CUSTOM_WORDS = { label: "Custom", note: "Your own choices below" } as const;

const listed = (rows: readonly PermissionRow[]) => {
  const names = rows.map((row) => ROWS[row].label.toLowerCase().replace("spectra", "Spectra"));
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");
};

/** What the model is told about its permissions, once in the environment. */
export function toldToModel(permissions: Permissions): string {
  if (permissions.unread)
    return "Spectra couldn't read just now what the user allows, so what is theirs can be neither read nor changed in this reply. They did not say no to anything. Answer what you can without it; when they asked for more, say in one sentence that it couldn't be checked and offer to try again.";
  const shown = profileShown(permissions);
  const sending = "An email, an invitation or anything else that goes to other people is made ready and waits for the user to press Send, whatever they chose.";
  const never = "You can never change your own permissions or delete the account; do not try, tell them it is in Settings, Permissions.";
  if (shown === "full")
    return `The user gave you full access: nothing you do is stopped or asked about, on their computer too. Use your own judgement and ask with ask_user before something they would not expect and could not get back. ${sending} ${never}`;
  const asks = PERMISSION_ROWS.filter((row) => permissions.rows[row] === "ask");
  const off = PERMISSION_ROWS.filter((row) => permissions.rows[row] === "off");
  return [
    `The user chose ${shown ? PROFILE_WORDS[shown].label : "their own permissions"}.`,
    asks.length ? `You are held for their answer, on a card that Spectra shows by itself, before: ${listed(asks)}. Call the tool; never ask for the same permission in words.` : "",
    "Everything else goes ahead and can be undone.",
    off.length ? `Refused before it runs: ${listed(off)}.` : "",
    "When something is refused or they say no: do not try it another way, do the rest, and say in one sentence what you did not do.",
    sending,
    never,
  ].filter(Boolean).join(" ");
}

/** What the model reads in place of a result when a call was refused. */
export function refusedWords(action: PermissionAction, reading = false): string {
  const after = "Do not try another way. Go on with the rest, and tell the user in one sentence what you did not do.";
  if (action === "own_permissions") return `Not done: only the user can change what an AI may do, in Settings, Permissions. ${after}`;
  if (action === "account") return `Not done: only the user can delete their account or change how they sign in. ${after}`;
  if (action === "send" || action === "hand_in") return `Not done: this goes to other people, so only the user's own press sends it. ${after}`;
  const name = isRow(action) ? ROWS[action].label : "this";
  if (isRow(action) && ROWS[action].onlyFull) return `Not done: only Full access lets an AI do this on the computer. ${after}`;
  return `Not done: the user turned off ${reading ? "reading " : ""}${name} in Settings, Permissions. ${after}`;
}
