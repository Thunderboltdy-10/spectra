import {
  BRIDGE_EXCLUSION_CHOICES,
  POLICY_PRESETS,
  bridgeExclusionGlobs,
  type StructureDirection,
  type SyncPolicyValues,
} from "./sync-policy";

/*
 * One protocol for every source (docs/workspace/02-sync.md). Computers,
 * Google Drive, OneDrive and Notion are adapters behind one interface; this
 * file is the only place that decides what a change on one side does to the
 * other. The Library, Connections, the AI and the tests read the same shapes
 * and never ask which source a thing comes from.
 *
 * Everything here is pure: the server, the Bridge protocol and the test
 * harness (shared/__tests__/sync-world.ts) all call the same functions.
 */

// ---------------------------------------------------------------- Sources

export type SourceKind = "computer" | "drive" | "onedrive" | "notion";

export type SourceCapabilities = {
  /** Folders mirror as folders; Notion's are pages with subpages. */
  folders: "folders" | "pages" | "when-granted";
  /** How a change is noticed without asking. */
  pushes: "watcher" | "push-notifications" | "change-notifications" | "webhooks";
  /** Deletes go to a trash that can give them back. */
  trash: boolean;
  /** PDFs, images and Office files can live at the source. */
  holdsFiles: boolean;
  /** How Spectra's own kinds (flashcards, quizzes, boards...) appear at the source. */
  spectraKinds: "spectra-file" | "link-page";
  /** How a write proves the source hasn't moved since it was read. */
  conditionalWrite: "hash" | "revision" | "etag" | "edited-time";
  /** Whether an item can change parent at the source. */
  moves: "yes" | "within-api";
  caseSensitiveNames: boolean;
  /** Windows' forbidden characters and reserved names apply. */
  windowsNames: boolean;
  /** Office apps leave `~$` lock files beside what they have open. */
  officeLocks: boolean;
  /** What the person calls the place deleted things go. */
  trashName: string;
  /** What the person calls the source, in a sentence. */
  label: string;
};

export const SOURCE_CAPABILITIES: Record<SourceKind, SourceCapabilities> = {
  computer: {
    folders: "folders",
    pushes: "watcher",
    trash: true,
    holdsFiles: true,
    spectraKinds: "spectra-file",
    conditionalWrite: "hash",
    moves: "yes",
    caseSensitiveNames: false,
    windowsNames: true,
    officeLocks: true,
    trashName: "Recycle Bin",
    label: "your computer",
  },
  drive: {
    folders: "when-granted",
    pushes: "push-notifications",
    trash: true,
    holdsFiles: true,
    spectraKinds: "spectra-file",
    conditionalWrite: "revision",
    moves: "yes",
    caseSensitiveNames: true,
    windowsNames: false,
    officeLocks: false,
    trashName: "Drive's trash",
    label: "Drive",
  },
  onedrive: {
    folders: "folders",
    pushes: "change-notifications",
    trash: true,
    holdsFiles: true,
    spectraKinds: "spectra-file",
    conditionalWrite: "etag",
    moves: "yes",
    caseSensitiveNames: false,
    windowsNames: true,
    officeLocks: true,
    trashName: "OneDrive's recycle bin",
    label: "OneDrive",
  },
  notion: {
    folders: "pages",
    pushes: "webhooks",
    trash: true,
    holdsFiles: false,
    spectraKinds: "link-page",
    conditionalWrite: "edited-time",
    moves: "within-api",
    caseSensitiveNames: true,
    windowsNames: false,
    officeLocks: false,
    trashName: "Notion's trash",
    label: "Notion",
  },
};

/** An item as an adapter lists it. `version` is whatever the source's cheap check returns. */
export type SourceItem = {
  sourceId: string;
  parentId: string | null;
  name: string;
  kind: "folder" | "file" | "page";
  version: string;
  mediaType?: string;
  bytes?: number;
  /** A shortcut, alias, symbolic link or Drive shortcut. */
  link?: boolean;
  /** A Notion database. */
  database?: boolean;
};

export type SourceChange =
  | { type: "created" | "updated"; item: SourceItem }
  | { type: "renamed"; item: SourceItem; previousName: string }
  | { type: "moved"; item: SourceItem; previousParentId: string | null }
  | { type: "trashed" | "restored"; item: SourceItem };

/** The source answered a conditional write: done at `version`, or it had moved on. */
export type WriteAnswer = { ok: true; version: string } | { ok: false; newerVersion: string };

/**
 * What every adapter implements. The Bridge protocol is the computer's
 * adapter; Drive, OneDrive and Notion implement it over their APIs.
 */
export interface SyncAdapter {
  readonly source: SourceKind;
  readonly capabilities: SourceCapabilities;
  list(folderId: string, cursor?: string): Promise<{ items: SourceItem[]; cursor?: string }>;
  changes(cursor: string): Promise<{ changes: SourceChange[]; cursor: string }>;
  version(sourceId: string): Promise<string | null>;
  read(sourceId: string): Promise<{ content: Uint8Array; version: string } | null>;
  write(sourceId: string, content: Uint8Array, baseVersion: string): Promise<WriteAnswer>;
  create(parentId: string, name: string, kind: SourceFormat, content: Uint8Array): Promise<SourceItem>;
  rename(sourceId: string, name: string): Promise<SourceItem>;
  move(sourceId: string, parentId: string): Promise<SourceItem>;
  trash(sourceId: string): Promise<{ version: string }>;
  restore(sourceId: string): Promise<SourceItem | null>;
  watch?(resource: string): Promise<{ channelId: string; expiresAt: number }>;
}

// ---------------------------------------------------------------- Formats

export type ArtifactKind =
  | "document"
  | "sheet"
  | "presentation"
  | "flashcards"
  | "quiz"
  | "plan"
  | "board"
  | "code"
  | "agent"
  | "file"
  | "email";

export type SourceFormat =
  | "docx" | "xlsx" | "pptx"
  | "google-doc" | "google-sheet" | "google-slides"
  | "notion-page" | "link-page"
  | "spectra-file"
  | "as-is"
  | "only-in-spectra"
  | "never";

const OFFICE: Partial<Record<ArtifactKind, SourceFormat>> = { document: "docx", sheet: "xlsx", presentation: "pptx" };
const GOOGLE: Partial<Record<ArtifactKind, SourceFormat>> = { document: "google-doc", sheet: "google-sheet", presentation: "google-slides" };

/** How an artifact of this kind is kept at the source (02, "Formats at the source"). */
export function formatAtSource(source: SourceKind, kind: ArtifactKind): SourceFormat {
  if (kind === "email") return "never";
  if (source === "notion") return kind === "document" ? "notion-page" : kind === "file" ? "only-in-spectra" : "link-page";
  if (kind === "file") return "as-is";
  const own = source === "drive" ? GOOGLE[kind] : OFFICE[kind];
  return own ?? "spectra-file";
}

/** The words for that format in a question: "as a Word file". */
export function formatWords(format: SourceFormat) {
  switch (format) {
    case "docx": return "as a Word file";
    case "xlsx": return "as an Excel file";
    case "pptx": return "as a PowerPoint file";
    case "google-doc": return "as a Google Doc";
    case "google-sheet": return "as a Google Sheet";
    case "google-slides": return "as Google Slides";
    case "notion-page": return "as a Notion page";
    case "link-page": return "as a page that opens it in Spectra";
    case "spectra-file": return "as a Spectra file";
    default: return "as it is";
  }
}

// ---------------------------------------------------------------- Sync and Copy

/** What the person picked, and what the source decided for them. */
export type SyncChoice =
  | "sync-folder"
  | "sync-computer-only"
  | "sync-file"
  | "sync-read-only-folder"
  | "sync-read-only-file"
  | "copy-from-computer";

/** Video, audio, archives and installers stay out; PDFs and images now come in (02, "What comes in"). */
export const NEW_FOLDER_EXCLUDES = BRIDGE_EXCLUSION_CHOICES
  .filter(({ id }) => id !== "pdf" && id !== "image")
  .flatMap(({ extensions }) => bridgeExclusionGlobs(extensions));

/**
 * The full stored values for a choice (02, "How Sync and Copy map onto the
 * engine"). Stored whole, so changing a preset later never changes a choice.
 */
export function policyForChoice(choice: SyncChoice): SyncPolicyValues {
  const base = { includeGlobs: [], excludeGlobs: [...NEW_FOLDER_EXCLUDES], timing: "continuous" as const };
  switch (choice) {
    case "sync-folder":
      return { ...POLICY_PRESETS.both, ...base, contentDirection: "bidirectional", discovery: "auto", structure: "mirror-both", cloudContent: "full", protectedOriginal: false };
    case "sync-computer-only":
      return { ...POLICY_PRESETS.device, ...base, discovery: "auto", structure: "mirror-both", cloudContent: "metadata-only", protectedOriginal: false };
    case "sync-file":
      return { ...POLICY_PRESETS.both, ...base, contentDirection: "bidirectional", discovery: "explicit", structure: "independent", cloudContent: "full", protectedOriginal: false };
    case "sync-read-only-folder":
      return { ...POLICY_PRESETS.linked, ...base, contentDirection: "local-to-spectra", discovery: "auto", structure: "mirror-from-disk", cloudContent: "full", protectedOriginal: true };
    case "sync-read-only-file":
      return { ...POLICY_PRESETS.linked, ...base, contentDirection: "local-to-spectra", discovery: "explicit", structure: "independent", cloudContent: "full", protectedOriginal: true };
    case "copy-from-computer":
      return { ...POLICY_PRESETS.spectra, ...base, contentDirection: "manual", discovery: "explicit", structure: "independent", cloudContent: "full", protectedOriginal: false };
  }
}

/** Read-only follows the source's permission, never the person (02): gaining edit rights lifts it. */
export function choiceForAccess(choice: SyncChoice, canEdit: boolean): SyncChoice {
  if (canEdit) return choice === "sync-read-only-folder" ? "sync-folder" : choice === "sync-read-only-file" ? "sync-file" : choice;
  return choice === "sync-folder" ? "sync-read-only-folder" : choice === "sync-file" ? "sync-read-only-file" : choice;
}

// ---------------------------------------------------------------- Sync settings

export type DeleteAnswer = "both" | "spectra-only" | "ask";
/** "keep-synced": it moves only in Spectra and stays synced with its original. */
export type MoveOutAnswer = "keep-synced" | "move" | "copy";
export type MoveInAnswer = "put" | "keep";

/** The four questions of Sync settings, each with its current answer (default first). */
export type SyncSettings = {
  when: "automatically" | "only-sync-now";
  newFiles: "add" | "show-under-new";
  onDelete: DeleteAnswer | null;
  kept: "computer-and-spectra" | "computer-only";
  moves: "at-source-too" | "only-in-spectra";
};

export function settingsFromPolicy(policy: Pick<SyncPolicyValues, "timing" | "discovery" | "cloudContent" | "structure">, onDelete: DeleteAnswer | null): SyncSettings {
  return {
    when: policy.timing === "manual" ? "only-sync-now" : "automatically",
    newFiles: policy.discovery === "auto" ? "add" : "show-under-new",
    onDelete,
    kept: policy.cloudContent === "full" ? "computer-and-spectra" : "computer-only",
    moves: policy.structure === "independent" ? "only-in-spectra" : "at-source-too",
  };
}

/** Each answer overwrites one field (02); everything else is kept as stored. */
export function applySettings(policy: SyncPolicyValues, change: Partial<Omit<SyncSettings, "onDelete">>): SyncPolicyValues {
  const next = { ...policy };
  if (change.when) next.timing = change.when === "only-sync-now" ? "manual" : "continuous";
  if (change.newFiles) next.discovery = change.newFiles === "add" ? "auto" : "ask";
  if (change.kept) next.cloudContent = change.kept === "computer-only" ? "metadata-only" : "full";
  if (change.moves) next.structure = change.moves === "only-in-spectra" ? "independent" : "mirror-both";
  return next;
}

// ---------------------------------------------------------------- First-time questions

export type DecisionOperation = "delete" | "move-out" | "move-in";

export type FolderDecisions = {
  delete?: DeleteAnswer;
  moveOut?: MoveOutAnswer;
  moveIn?: MoveInAnswer;
};

export type QuestionId = "delete" | "move-out" | "move-in" | "move-to-other-source" | "no-trash" | "restore-at-source";

/**
 * How a stored answer is kept in `syncStructureDecisions`: the answer as the
 * person picked it, and `action`, the engine's word for whether it reaches the source.
 */
export function storedDecision(operation: DecisionOperation, answer: DeleteAnswer | MoveOutAnswer | MoveInAnswer) {
  const propagate = answer === "both" || answer === "move" || answer === "put";
  return { operation, answer, direction: "spectra-to-disk" as StructureDirection, action: propagate ? ("propagate" as const) : ("ignore" as const), ask: answer === "ask" };
}

/** A recorded decision read back. `ask` rows keep asking. */
export function answerFromStored(operation: DecisionOperation, row: { action: "propagate" | "ignore"; ask?: boolean; answer?: string }) {
  const valid: Record<DecisionOperation, readonly string[]> = { delete: ["both", "spectra-only", "ask"], "move-out": ["keep-synced", "move", "copy"], "move-in": ["put", "keep"] };
  if (row.answer && valid[operation].includes(row.answer)) return row.answer;
  if (operation === "delete") return row.ask ? "ask" : row.action === "propagate" ? "both" : "spectra-only";
  if (operation === "move-out") return row.action === "propagate" ? "move" : "keep-synced";
  return row.action === "propagate" ? "put" : "keep";
}

// ---------------------------------------------------------------- Operations

export type Side = "spectra" | "source";
export type Actor = "person" | "ai" | "other-person" | "catch-up" | "source";
export type LinkKind = "synced-folder" | "file" | "read-only-file" | "copy";

export type SyncEvent =
  | { op: "edit"; from: Side; otherSide?: "same-parts" | "other-parts" | "unmatchable" }
  | { op: "rename"; from: Side; name: string; otherSideRenamed?: boolean }
  | { op: "move"; from: Side; to: "inside" | "out" | "other-folder-same-source" | "other-source" }
  | { op: "move-in"; kind: ArtifactKind }
  | { op: "new"; from: Side; kind: ArtifactKind }
  | { op: "duplicate"; from: Side; kind: ArtifactKind }
  | { op: "also-show-in" }
  | { op: "delete"; from: Side; editedOnOtherSideSince?: boolean; noTrash?: boolean }
  | { op: "restore"; from: Side; inSourceTrash?: boolean; goneForGood?: boolean };

export type SyncContext = {
  source: SourceKind;
  link: LinkKind;
  decisions: FolderDecisions;
  /** Who made the change. Only the person's own deletes skip the mass-change guard. */
  actor: Actor;
  /** New files come in by themselves, or wait under New. */
  discovery?: "auto" | "ask" | "explicit";
  /** "When I move things here": `independent` keeps every move in Spectra; content and names still sync. */
  structure?: "mirror-both" | "independent";
};

export type Effect =
  | { at: Side; do: "write"; merge: boolean }
  | { at: "spectra"; do: "keep-both-parts" }
  | { at: "source"; do: "keep-both-files" }
  | { at: Side; do: "rename"; safe?: boolean }
  | { at: Side; do: "move" }
  | { at: Side; do: "create"; format: SourceFormat; name?: "copy" }
  | { at: Side; do: "trash"; withContent?: boolean }
  | { at: Side; do: "restore"; fromSnapshot?: boolean }
  | { at: "spectra"; do: "unlink" }
  /** It leaves the folder's place in Spectra and stays synced with its original, as a single synced file. */
  | { at: "spectra"; do: "detach" }
  | { at: "spectra"; do: "only-in-spectra" }
  | { at: "spectra"; do: "show-under-new" }
  | { at: "spectra"; do: "update-path" }
  | { at: "spectra"; do: "match-back" }
  | { at: "spectra"; do: "needs-you"; kind: "clash" | "held_batch" | "other-person" | "failed_write" }
  | { at: "spectra"; do: "offer"; offer: "use-source-name" | "keep-a-copy" | "also-trash-at-source" | "restore-at-source"; days?: number }
  | { at: "spectra"; do: "say"; line: "moved-out" | "deleted-at-source" | "kept-because-edited" | "move-stays-in-spectra" };

/** `fallback` is what the adapter does instead when the source refuses. */
export type Decision = { effects: Effect[]; ask?: QuestionId; fallback?: "move-stays-in-spectra" };

const none: Decision = { effects: [] };
const other = (side: Side): Side => (side === "spectra" ? "source" : "spectra");

/** Deletes and moves out by anyone but the person, or in a catch-up, pass the mass-change guard. */
export function guardApplies(actor: Actor) {
  return actor !== "person";
}

/**
 * The one decision for an event in a synced folder, a single synced file, a
 * read-only file or a copy. Every row of 02's operation tables is a case of
 * this function; the test harness runs each per adapter and per direction.
 */
export function decideSyncEvent(event: SyncEvent, context: SyncContext): Decision {
  const caps = SOURCE_CAPABILITIES[context.source];
  if (context.link === "copy") return decideForCopy(event);
  if (context.link === "read-only-file") return decideForReadOnly(event);
  if (context.link === "file") return decideForFile(event);

  switch (event.op) {
    case "edit":
      return decideEdit(event);
    case "rename":
      if (event.from === "spectra") return { effects: [{ at: "source", do: "rename", safe: true }] };
      return {
        effects: [
          { at: "spectra", do: "rename" },
          ...(event.otherSideRenamed ? [{ at: "spectra" as const, do: "offer" as const, offer: "use-source-name" as const, days: 7 }] : []),
        ],
      };
    case "move":
      return decideMove(event, context, caps);
    case "move-in": {
      const format = formatAtSource(context.source, event.kind);
      if (format === "only-in-spectra" || format === "never") return { effects: [{ at: "spectra", do: "only-in-spectra" }] };
      const answer = context.decisions.moveIn;
      if (!answer) return { effects: [], ask: "move-in" };
      return answer === "put" ? { effects: [{ at: "source", do: "create", format }] } : { effects: [{ at: "spectra", do: "only-in-spectra" }] };
    }
    case "new":
    case "duplicate": {
      if (event.from === "source")
        return { effects: [context.discovery === "auto" || context.discovery === undefined ? { at: "spectra", do: "create", format: "as-is" } : { at: "spectra", do: "show-under-new" }] };
      const format = formatAtSource(context.source, event.kind);
      if (format === "only-in-spectra" || format === "never") return { effects: [{ at: "spectra", do: "only-in-spectra" }] };
      return { effects: [{ at: "source", do: "create", format, ...(event.op === "duplicate" ? { name: "copy" as const } : {}) }] };
    }
    case "also-show-in":
      return none;
    case "delete":
      return decideDelete(event, context);
    case "restore":
      if (event.from === "source") return { effects: [{ at: "spectra", do: "match-back" }, { at: "spectra", do: "restore" }] };
      return { effects: [{ at: "spectra", do: "restore" }, { at: "source", do: "restore", fromSnapshot: !event.inSourceTrash }] };
  }
}

function decideEdit(event: Extract<SyncEvent, { op: "edit" }>): Decision {
  const to = other(event.from);
  if (event.otherSide === "unmatchable") return { effects: [{ at: "source", do: "keep-both-files" }] };
  if (event.otherSide === "same-parts")
    // The source keeps its version so the file outside Spectra is whole; Spectra keeps its own beside it.
    return { effects: [{ at: "spectra", do: "write", merge: true }, { at: "spectra", do: "keep-both-parts" }, { at: "spectra", do: "needs-you", kind: "clash" }] };
  return { effects: [{ at: to, do: "write", merge: event.otherSide === "other-parts" }] };
}

function decideMove(event: Extract<SyncEvent, { op: "move" }>, context: SyncContext, caps: SourceCapabilities): Decision {
  const independent = context.structure === "independent";
  if (event.from === "source") {
    // Reorganised in Spectra: a move at the source only changes the path shown in Details.
    if (independent && event.to === "inside") return { effects: [{ at: "spectra", do: "update-path" }] };
    if (event.to === "out")
      return { effects: [{ at: "spectra", do: "trash", withContent: true }, { at: "spectra", do: "say", line: "moved-out" }, { at: "spectra", do: "offer", offer: "keep-a-copy" }] };
    if (event.to === "other-source") return { effects: [{ at: "spectra", do: "trash", withContent: true }, { at: "spectra", do: "match-back" }] };
    return { effects: [{ at: "spectra", do: "move" }] };
  }
  if (independent && event.to !== "other-source") return event.to === "out" ? { effects: [{ at: "spectra", do: "detach" }] } : none;
  // Where Notion's API refuses a new parent, the adapter keeps the move in Spectra and says so once.
  if (event.to === "inside" || event.to === "other-folder-same-source")
    return { effects: [{ at: "source", do: "move" }], ...(caps.moves === "within-api" ? { fallback: "move-stays-in-spectra" as const } : {}) };
  if (event.to === "other-source") return { effects: [], ask: "move-to-other-source" };
  // Out of the synced folder: the source loses it (to its trash), Spectra keeps it.
  if (context.actor === "other-person") return { effects: [{ at: "spectra", do: "needs-you", kind: "other-person" }] };
  const answer = context.decisions.moveOut;
  if (!answer) return { effects: [], ask: "move-out" };
  if (answer === "copy") return { effects: [{ at: "spectra", do: "create", format: "as-is", name: "copy" }] };
  if (answer === "keep-synced") return { effects: [{ at: "spectra", do: "detach" }] };
  return { effects: [{ at: "source", do: "trash" }, { at: "spectra", do: "unlink" }] };
}

function decideDelete(event: Extract<SyncEvent, { op: "delete" }>, context: SyncContext): Decision {
  if (event.editedOnOtherSideSince)
    // Any edit beats a delete: the side that deleted gets the thing back.
    return { effects: [{ at: event.from, do: "restore", fromSnapshot: event.from === "source" }, { at: "spectra", do: "say", line: "kept-because-edited" }] };
  if (event.from === "source")
    // A delete at the source never takes the content, and asks nothing.
    return { effects: [{ at: "spectra", do: "trash", withContent: true }, { at: "spectra", do: "say", line: "deleted-at-source" }] };
  if (context.actor === "other-person")
    // Other people's deletes never reach the owner's source by themselves.
    return { effects: [{ at: "spectra", do: "trash", withContent: true }, { at: "spectra", do: "needs-you", kind: "other-person" }] };
  if (event.noTrash) return { effects: [], ask: "no-trash" };
  const answer = context.decisions.delete;
  if (!answer || answer === "ask") return { effects: [], ask: "delete" };
  if (answer === "spectra-only") return { effects: [{ at: "spectra", do: "trash", withContent: true }, { at: "spectra", do: "unlink" }] };
  return { effects: [{ at: "spectra", do: "trash", withContent: true }, { at: "source", do: "trash" }] };
}

function decideForFile(event: SyncEvent): Decision {
  switch (event.op) {
    case "edit":
      return decideEdit(event);
    case "rename":
      return event.from === "spectra" ? { effects: [{ at: "source", do: "rename", safe: true }] } : { effects: [{ at: "spectra", do: "rename" }] };
    case "move":
      // A single file's place in Spectra is Spectra's own; the original never moves.
      return event.from === "source" ? { effects: [{ at: "spectra", do: "update-path" }] } : none;
    case "delete":
      if (event.from === "source") return { effects: [{ at: "spectra", do: "trash", withContent: true }, { at: "spectra", do: "say", line: "deleted-at-source" }] };
      return { effects: [{ at: "spectra", do: "trash", withContent: true }, { at: "spectra", do: "unlink" }, { at: "spectra", do: "offer", offer: "also-trash-at-source" }] };
    case "restore":
      if (event.from === "source") return { effects: [{ at: "spectra", do: "match-back" }, { at: "spectra", do: "restore" }] };
      if (event.goneForGood) return { effects: [{ at: "spectra", do: "restore" }, { at: "spectra", do: "unlink" }] };
      return { effects: [{ at: "spectra", do: "restore" }], ask: event.inSourceTrash ? "restore-at-source" : undefined };
    default:
      return none;
  }
}

function decideForReadOnly(event: SyncEvent): Decision {
  switch (event.op) {
    case "edit":
      return event.from === "source" ? { effects: [{ at: "spectra", do: "write", merge: false }] } : none;
    case "rename":
      return event.from === "source" ? { effects: [{ at: "spectra", do: "rename" }] } : none;
    case "move":
      return event.from === "source" ? { effects: [{ at: "spectra", do: "update-path" }] } : none;
    case "delete":
      if (event.from === "source") return { effects: [{ at: "spectra", do: "trash", withContent: true }, { at: "spectra", do: "say", line: "deleted-at-source" }] };
      return { effects: [{ at: "spectra", do: "trash", withContent: true }, { at: "spectra", do: "unlink" }] };
    case "restore":
      return decideForFile(event);
    default:
      return none;
  }
}

function decideForCopy(event: SyncEvent): Decision {
  if ("from" in event && event.from === "source") return none;
  if (event.op === "delete") return { effects: [{ at: "spectra", do: "trash", withContent: true }] };
  if (event.op === "restore") return { effects: [{ at: "spectra", do: "restore" }] };
  return none;
}

/** Whether Spectra may change this thing at all: read-only sources take no edits or renames from Spectra. */
export function spectraMayChange(link: LinkKind, op: SyncEvent["op"]) {
  if (link !== "read-only-file") return true;
  return op !== "edit" && op !== "rename";
}

// ---------------------------------------------------------------- The synced folder itself

export type RootEvent =
  | { op: "rename"; from: Side; renamedInSpectra?: boolean }
  | { op: "move-in-library" }
  | { op: "move-into-synced-folder" }
  | { op: "missing" }
  | { op: "delete" }
  | { op: "stop" }
  | { op: "pause" }
  | { op: "access-lost"; days: number };

export type RootDecision =
  | { do: "rename-at-source" }
  | { do: "follow-source-name" }
  | { do: "keep-spectra-name" }
  | { do: "nothing" }
  | { do: "refuse"; line: "already-synced" }
  | { do: "needs-you"; kind: "missing_folder" | "reconnect" }
  | { do: "ask"; recommended: "remove-from-spectra" | "keep-everything" }
  | { do: "wait" }
  | { do: "become-copies" };

/** Access stays this long before a folder's artifacts become copies from their snapshots. */
export const ACCESS_LOST_DAYS = 30;

export function decideRootEvent(event: RootEvent): RootDecision {
  switch (event.op) {
    case "rename":
      if (event.from === "spectra") return { do: "rename-at-source" };
      return event.renamedInSpectra ? { do: "keep-spectra-name" } : { do: "follow-source-name" };
    case "move-in-library":
      return { do: "nothing" };
    case "move-into-synced-folder":
      return { do: "refuse", line: "already-synced" };
    case "missing":
      // Never deletes anything in Spectra.
      return { do: "needs-you", kind: "missing_folder" };
    case "delete":
      return { do: "ask", recommended: "remove-from-spectra" };
    case "stop":
      return { do: "ask", recommended: "keep-everything" };
    case "pause":
      return { do: "wait" };
    case "access-lost":
      return event.days >= ACCESS_LOST_DAYS ? { do: "become-copies" } : { do: "needs-you", kind: "reconnect" };
  }
}

// ---------------------------------------------------------------- The mass-change guard

export const MASS_WINDOW_MS = 2 * 60_000;
/** Deletes queued this long before the computer picks them up are a catch-up, which the guard looks at. */
export const CATCH_UP_AFTER_MS = 60 * 60_000;
export const MASS_HOLD_OVER = 20;
export const MASS_SHARE_ITEMS = 5;
export const MASS_SHARE = 0.1;

export type BatchItem = {
  /** Things inside a folder count with it. */
  count: number;
  kind: "delete" | "move-out" | "unreadable";
};

/**
 * A batch of deletes or moves out from one side, gathered over two minutes,
 * is held when it is large, or a large share of the folder. Files rewritten
 * into something Spectra can't read count like deletes.
 */
export function massChangeHeld(batch: readonly BatchItem[], folderItems: number, actor: Actor) {
  if (!guardApplies(actor)) return false;
  const items = batch.reduce((sum, item) => sum + Math.max(1, item.count), 0);
  if (items > MASS_HOLD_OVER) return true;
  return items >= MASS_SHARE_ITEMS && folderItems > 0 && items / folderItems > MASS_SHARE;
}

/**
 * "Ana's laptop removed 143 files from School". Files rewritten into something
 * that can't be opened count too: "Ana's laptop removed or broke 143 files in School".
 */
export function heldBatchTitle(where: string, items: number, folder: string, broken: "none" | "some" | "all" = "none") {
  const files = `${items.toLocaleString("en-GB")} ${items === 1 ? "file" : "files"}`;
  if (broken === "all") return `${where} changed ${files} in ${folder} so they can't be opened`;
  if (broken === "some") return `${where} removed or broke ${files} in ${folder}`;
  return `${where} removed ${files} from ${folder}`;
}

// ---------------------------------------------------------------- Names

const WINDOWS_FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
export const WINDOWS_PATH_LIMIT = 260;

/**
 * A name the source accepts. Spectra keeps its own; the source's is shown
 * under it in Details when they differ.
 */
export function safeSourceName(name: string, source: SourceKind) {
  const caps = SOURCE_CAPABILITIES[source];
  let safe = name.normalize("NFC");
  if (caps.windowsNames) {
    safe = safe.replace(WINDOWS_FORBIDDEN, " ").replace(/[. ]+$/, "");
    if (WINDOWS_RESERVED.test(safe)) safe = `${safe} (Spectra)`;
  } else {
    safe = safe.replace(/[/\u0000]/g, " ");
  }
  safe = safe.replace(/\s{2,}/g, " ").trim();
  return safe || "Untitled";
}

/** A rename that changes only capital letters is still a rename, on every source. */
export function isCaseOnlyRename(before: string, after: string) {
  return before !== after && before.toLocaleLowerCase() === after.toLocaleLowerCase();
}

/** Two names clash at the source when it can't tell them apart. */
export function namesClash(a: string, b: string, source: SourceKind) {
  return SOURCE_CAPABILITIES[source].caseSensitiveNames ? a === b : a.toLocaleLowerCase() === b.toLocaleLowerCase();
}

export function pathTooLong(path: string, source: SourceKind) {
  return SOURCE_CAPABILITIES[source].windowsNames && path.length >= WINDOWS_PATH_LIMIT;
}

// ---------------------------------------------------------------- What comes in

export const INTAKE_MAX_BYTES = 100 * 1024 * 1024;
export const SYNCED_FOLDER_ITEM_LIMIT = 10_000;

export type SkipReason = "video" | "audio" | "archive" | "installer" | "too-large" | "link" | "database" | "office-lock";

export const SKIP_REASON_WORDS: Record<SkipReason, string> = {
  video: "Videos aren't synced",
  audio: "Audio isn't synced",
  archive: "Archives aren't synced",
  installer: "Installers aren't synced",
  "too-large": "Over 100 MB",
  link: "Shortcuts aren't followed",
  database: "Notion databases aren't synced",
  "office-lock": "Office's own lock file",
};

/** Only size can't be overridden with "Add it anyway". */
export function skipCanBeOverridden(reason: SkipReason) {
  return reason !== "too-large" && reason !== "office-lock";
}

const EXTENSION_GROUPS = Object.fromEntries(
  BRIDGE_EXCLUSION_CHOICES.flatMap(({ id, extensions }) => extensions.map((extension) => [extension, id])),
) as Record<string, (typeof BRIDGE_EXCLUSION_CHOICES)[number]["id"]>;

/** Word's `~$Essay.docx`, LibreOffice's `.~lock.Essay.docx#` and Word's `~WRL0001.tmp` are never brought in. */
export function isOfficeLockFile(name: string) {
  const base = name.split(/[\\/]/).pop() ?? name;
  return base.startsWith("~$") || /^\.~lock\..*#$/.test(base) || /^~wr[a-z]\d+\.tmp$/i.test(base);
}

export type IntakeVerdict = { comesIn: true; as: "office" | "pdf" | "image" | "page" | "file" } | { comesIn: false; reason: SkipReason };

/** Whether a source item comes into a synced folder (02, "What comes in"). */
export function intakeFor(item: Pick<SourceItem, "name" | "bytes" | "link" | "database" | "kind">, allowed: readonly SkipReason[] = []): IntakeVerdict {
  if (isOfficeLockFile(item.name)) return { comesIn: false, reason: "office-lock" };
  if (item.database) return allowed.includes("database") ? { comesIn: true, as: "page" } : { comesIn: false, reason: "database" };
  if (item.link) return allowed.includes("link") ? { comesIn: true, as: "file" } : { comesIn: false, reason: "link" };
  if (item.kind === "page") return { comesIn: true, as: "page" };
  if ((item.bytes ?? 0) > INTAKE_MAX_BYTES) return { comesIn: false, reason: "too-large" };
  const extension = item.name.includes(".") ? item.name.split(".").pop()!.toLowerCase() : "";
  if (["docx", "xlsx", "pptx", "doc", "xls", "ppt"].includes(extension)) return { comesIn: true, as: "office" };
  const group = EXTENSION_GROUPS[extension];
  if (group === "pdf") return { comesIn: true, as: "pdf" };
  if (group === "image") return { comesIn: true, as: "image" };
  if (group && !allowed.includes(group)) return { comesIn: false, reason: group };
  return { comesIn: true, as: "file" };
}

// ---------------------------------------------------------------- Budgets and breakers

/*
 * Nothing here stops a sync until tomorrow. Heavy use only spreads automatic
 * work out, more the longer it lasts: a first day spent bringing everything in
 * runs at full speed, and a fault that syncs for days on end slows to a trickle.
 */

/** A day past this is listed for the operator (convex/costCanary.ts). It holds nothing back. */
export const PERSON_SYNCS_PER_DAY = 5_000;
/** Automatic syncs one person may have in seven days before they are spread out. */
export const PERSON_SYNCS_PER_WEEK = 25_000;

/** The gap between a person's automatic syncs once their week is this full. First syncs of new files don't wait. */
export function personGapMs(weekSends: number) {
  const over = weekSends / PERSON_SYNCS_PER_WEEK;
  return over < 1 ? 0 : over < 2 ? 2_000 : over < 4 ? 10_000 : 60_000;
}

/** One file's automatic syncs: past its hour or its day they come further apart. */
export type Pace = { hour: number; day: number; gapsMs: readonly [hour: number, day: number, days: number] };

export function paceGapMs(pace: Pace, hourSends: number, daySends: number) {
  if (daySends >= pace.day * 2) return pace.gapsMs[2];
  if (daySends >= pace.day) return pace.gapsMs[1];
  return hourSends >= pace.hour ? pace.gapsMs[0] : 0;
}

/** Newer versions a computer sends in a day before the week is looked at, and in a week before the rest waits for tomorrow. */
export const COMPUTER_UPLOAD_BYTES_PER_DAY = 2 * 1024 * 1024 * 1024;
export const COMPUTER_UPLOAD_BYTES_PER_WEEK = 15 * 1024 * 1024 * 1024;
export const PROVIDER_SPACING_MS: Record<Exclude<SourceKind, "computer">, number> = { notion: 340, drive: 25, onedrive: 25 };

/** A link that changes back and forth this often with nobody typing is paused. */
export const FLAP_LIMIT = 10;
export const FLAP_WINDOW_MS = 10 * 60_000;

export function isFlapping(changeTimes: readonly number[], now: number, typing: boolean) {
  if (typing) return false;
  return changeTimes.filter((at) => now - at <= FLAP_WINDOW_MS).length > FLAP_LIMIT;
}

/** Tries towards a source, then Needs you (02, "Budgets and breakers"). */
export const SOURCE_RETRY_MS = [30_000, 2 * 60_000, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000] as const;

/** When the next try is due after `attempts` failed ones, or null once they're used up. */
export function sourceRetryAt(now: number, attempts: number): number | null {
  if (attempts < 1) return now;
  const delay = SOURCE_RETRY_MS[attempts - 1];
  return delay === undefined ? null : now + delay;
}

/** A write that fails this many times stops and goes to Needs you, the edit kept. */
export const FAILING_WRITER_LIMIT = 3;

export function writerStops(failures: number) {
  return failures >= FAILING_WRITER_LIMIT;
}

// ---------------------------------------------------------------- Files an app has open

/**
 * While Office holds a file, a write waits. The computer reports the unlock
 * within seconds (it looks every 2 s), and that report wakes the write at
 * once, so waiting longer between tries costs nothing. Tries back off and
 * stop after a bounded number; from then on only the unlock wakes the write.
 */
export const LOCKED_RETRY_MS = [30_000, 60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 15 * 60_000, 30 * 60_000];
export const LOCKED_TRIES_PER_FILE = 12;
/** Past the bound, one look every six hours in case an unlock report was lost. */
export const LOCKED_REST_MS = 6 * 60 * 60_000;

/** When a write to a locked file tries again. */
export function lockedRetryAt(now: number, lockedTries: number) {
  if (lockedTries >= LOCKED_TRIES_PER_FILE) return now + LOCKED_REST_MS;
  return now + LOCKED_RETRY_MS[Math.min(Math.max(0, lockedTries), LOCKED_RETRY_MS.length - 1)];
}

/** After an unlock, the pending write goes within this long. */
export const UNLOCKED_WRITE_WITHIN_MS = 60_000;
