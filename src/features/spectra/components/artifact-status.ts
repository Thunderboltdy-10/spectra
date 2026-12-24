import type { IconName } from "@/components/icons";
import {
  replicaHasNativeLock,
  type ReplicaState,
  type SyncPresentation,
} from "../bridge/status";

/*
 * The status control's model (EDITORS.md, "The status control"). One state
 * for the whole artifact, read from the one sync presenter, so the header,
 * the AI and the tests agree on what a glance should say. Pure: the control
 * renders it and the life moments react to its changes.
 */

export type ArtifactStatusState =
  | "saved"
  | "saving"
  | "offline"
  | "syncing"
  | "waitingOffice"
  | "fileBehind"
  | "readOnly"
  | "versions"
  | "problem";

export type ArtifactStatusActionKind =
  | "retry"
  | "reconnect"
  | "sign-in"
  | "keep-spectra"
  | "keep-office"
  | "compare"
  | "open-in-office"
  | "show-in-folder"
  | "review-draft"
  | "put-back"
  | "history";

export type ArtifactStatusAction = { kind: ArtifactStatusActionKind; label: string };

export type ArtifactStatusReplica = {
  kind: "cloud" | "local";
  state: ReplicaState;
  lastVerifiedAt?: number;
  retryAt?: number;
  errorCode?: string;
  relativePath?: string;
  /** A local copy on the computer this page runs on. Unknown counts as not. */
  here?: boolean;
};

export type ArtifactStatusInput = {
  presentation: Pick<SyncPresentation, "key" | "state" | "label" | "detail" | "action">;
  replicas: readonly ArtifactStatusReplica[];
  /** The name of the desktop folder that holds the file, e.g. "Documents". */
  folderLabel?: string;
  /** "Word", "Excel", "PowerPoint" for a native Office file. */
  officeApplication?: string;
  /** Where a sync writes when it is not a file, as "OneNote": named in the status. */
  syncTarget?: string;
  /** The last write to the file (or read of it) did not work. */
  fileProblem?: { message: string; retrying: boolean };
  /** The computer that has the file can't be reached from here: its name, and whether it misses the latest changes. */
  fileAway?: { computer?: string; behind: boolean };
  /** Changes the file can't hold, kept in Spectra. */
  unwritten?: number;
  /** Spectra is writing to the desktop file right now. */
  nativeActivity?: boolean;
  /** Newer work is on its way in: from the file, or from Spectra on another device. */
  incoming?: "file" | "spectra";
  /** Spectra and the desktop file both changed (the native conflict). */
  nativeConflict?: boolean;
  /** Clashing paragraphs still to choose, when every one is shown in place in the document. */
  conflictParagraphs?: number;
  /** A draft kept on this device overlaps a newer change and waits for review. */
  draftReview?: boolean;
  /** When this work was last saved, if no replica has said. */
  savedAt?: number;
  now: number;
  /** The actions this surface can carry out. Unknown ones are not offered. */
  can?: Partial<Record<ArtifactStatusActionKind, boolean>>;
};

export type ArtifactStatus = {
  state: ArtifactStatusState;
  /** The state's name in the popover, when the surface is not a work ("Syncing" on School). */
  name?: string;
  glyph: IconName;
  /** The state hue, on the glyph's accent. */
  hue: string;
  /** A word or two beside the glyph while something is happening. */
  words?: string;
  /** The glyph plays its animation continuously. */
  running: boolean;
  /** The hover sentence. */
  sentence: string;
  /** The popover's facts, label then value. */
  facts: { label: string; value: string }[];
  actions: ArtifactStatusAction[];
};

const GLYPH: Record<ArtifactStatusState, IconName> = {
  saved: "saved",
  saving: "saving",
  offline: "offline",
  syncing: "syncing",
  waitingOffice: "locked",
  fileBehind: "syncing",
  readOnly: "readOnly",
  versions: "versions",
  problem: "problem",
};

const HUE: Record<ArtifactStatusState, string> = {
  saved: "var(--success)",
  saving: "var(--accent-cyan)",
  offline: "var(--text-tertiary)",
  syncing: "var(--accent-cyan)",
  waitingOffice: "var(--warning)",
  fileBehind: "var(--warning)",
  readOnly: "var(--accent-cyan)",
  versions: "var(--danger)",
  problem: "var(--danger)",
};

/** "just now", "1 min ago", "2 hr ago", "yesterday", "3 days ago". */
export function savedAgo(at: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

/** The file's own name: "Essay.docx" from "Biology/Essay.docx". */
export function fileNameOf(relativePath: string | undefined): string | undefined {
  if (!relativePath) return undefined;
  const parts = relativePath.split(/[\\/]+/).filter(Boolean);
  return parts.at(-1);
}

/** A friendly folder trail, never a path: "Documents › Biology". */
export function folderTrailOf(folderLabel: string | undefined, relativePath: string | undefined): string | undefined {
  const folders = (relativePath ?? "").split(/[\\/]+/).filter(Boolean).slice(0, -1);
  const trail = [folderLabel?.trim(), ...folders].filter((part): part is string => Boolean(part));
  if (!trail.length) return undefined;
  // A deep trail keeps its ends: the place the user knows, and the folder it is in.
  return trail.length > 3 ? `${trail[0]} › … › ${trail.at(-1)}` : trail.join(" › ");
}

function stateOf(input: ArtifactStatusInput): ArtifactStatusState {
  const { presentation, replicas } = input;
  if (presentation.state === "read_only") return "readOnly";
  if (input.nativeConflict || input.draftReview || presentation.key === "conflict") return "versions";
  if (presentation.key === "error") return "problem";
  if (presentation.action?.kind === "sign-in" || presentation.key === "device") return "problem";
  if (input.incoming && !input.fileProblem && presentation.key !== "syncing" && presentation.key !== "saving" &&
      presentation.state !== "offline" && presentation.state !== "pending") return "syncing";
  if (presentation.state === "saving" || presentation.state === "pending") {
    if (replicas.some(replicaHasNativeLock)) return "waitingOffice";
    if (retrying(replicas)) return "problem";
    if (presentation.key === "access") return "saving";
    if (presentation.key === "syncing" || input.nativeActivity) return "syncing";
    return "saving";
  }
  if (presentation.state === "offline") return "offline";
  if (input.fileProblem) return "problem";
  if (fileIsBehind(input)) return "fileBehind";
  return "saved";
}

/** The file on this computer is older than what Spectra holds. */
function fileIsBehind(input: ArtifactStatusInput) {
  // Its computer is off: the file catches up by itself, and nothing done here would bring it forward.
  if (input.fileAway) return false;
  const locals = input.replicas.filter((replica) => replica.kind === "local" && replica.state !== "unavailable");
  const local = locals.find((replica) => replica.here) ?? locals[0];
  return Boolean(input.officeApplication && local?.state === "behind");
}

function retrying(replicas: readonly ArtifactStatusReplica[]) {
  return replicas.some(
    (replica) => replica.state === "pending" && replica.retryAt !== undefined && Boolean(replica.errorCode),
  );
}

/** The app or computer that holds the work's file, as a sync names it. */
function fileHome(input: ArtifactStatusInput) {
  const named = input.officeApplication ?? input.syncTarget;
  if (named) return named;
  const locals = input.replicas.filter((replica) => replica.kind === "local" && replica.state !== "unavailable");
  if (!locals.length) return undefined;
  return locals.some((replica) => replica.here) ? "this computer" : "your computer";
}

/** "Syncing to Word", "Syncing from Word": which way, when a file is what syncs. */
function syncingWords(input: ArtifactStatusInput) {
  const home = fileHome(input);
  if (input.incoming && !input.nativeActivity) return input.incoming === "file" && home ? `Syncing from ${home}` : "Catching up";
  return home ? `Syncing to ${home}` : "Saving";
}

function wordsOf(state: ArtifactStatusState, input: ArtifactStatusInput) {
  const app = input.officeApplication ?? "Office";
  switch (state) {
    case "saved":
      return undefined;
    case "saving":
      return input.presentation.key === "access" ? input.presentation.label : "Saving";
    case "syncing":
      // The file's name is the title beside it; the sentence names it.
      return syncingWords(input);
    case "waitingOffice":
      return `Open in ${app}`;
    case "readOnly":
      return "Read only";
    case "versions":
      if (input.nativeConflict && input.conflictParagraphs)
        return input.conflictParagraphs === 1 ? "1 paragraph needs a choice" : `${input.conflictParagraphs} paragraphs need a choice`;
      return "Two versions";
    case "offline":
      return input.presentation.key === "offline" ? "Offline" : input.presentation.label;
    case "problem":
      if (input.presentation.action?.kind === "sign-in") return "Signed out";
      if (input.presentation.key === "device") return input.presentation.label;
      if (input.fileProblem && input.presentation.key !== "error")
        return input.fileProblem.retrying ? "Retrying" : `Not in ${input.officeApplication ?? "the file"} yet`;
      return retrying(input.replicas) ? "Retrying" : "Couldn't save";
    case "fileBehind":
      return `Not in ${app} yet`;
  }
}

export function artifactStatusOf(input: ArtifactStatusInput): ArtifactStatus {
  const state = stateOf(input);
  const can = input.can ?? {};
  const app = input.officeApplication ?? "Office";
  // The copy on this computer first: with the same folder synced on two
  // computers (OneDrive), the other one's copy may be older or elsewhere.
  const present = input.replicas.filter((replica) => replica.kind === "local" && replica.state !== "unavailable");
  const local = present.find((replica) => replica.here) ?? present[0];
  const onThisComputer = Boolean(local?.here) || (!input.fileAway && !present.some((replica) => replica.here !== undefined));
  const fileName = fileNameOf(local?.relativePath);
  const trail = folderTrailOf(input.folderLabel, local?.relativePath);
  const verified = input.replicas
    .map((replica) => replica.lastVerifiedAt)
    .filter((value): value is number => typeof value === "number");
  // Spectra's own save is the latest one; a file checked later counts too.
  const times = input.savedAt === undefined ? verified : [...verified, input.savedAt];
  const savedAt = times.length ? Math.max(...times) : undefined;
  const ago = savedAt === undefined ? undefined : savedAgo(savedAt, input.now);
  const computer = onThisComputer ? "this computer" : (input.fileAway?.computer ?? (input.fileAway ? "your computer" : "your other computer"));
  const where = local ? (trail ? `on ${computer} in ${trail}` : `on ${computer}`) : undefined;

  const sentence = (() => {
    if (state === "saved") {
      const saved = ago ? `Saved ${ago}` : "Saved";
      if (local && input.fileAway && (input.fileAway.behind || local.state !== "current"))
        return `${saved} in Spectra. ${fileName ?? "The file"} on ${computer} catches up when Spectra for desktop is open there.`;
      if (local && input.unwritten)
        return `${saved} in Spectra. ${input.unwritten === 1 ? "One change" : `${input.unwritten} changes`} can't be in ${fileName ?? `the ${app} file`}.`;
      return where && local?.state === "current" ? `${saved}, and ${where}.` : `${saved}.`;
    }
    if (state === "fileBehind") {
      return `Saved in Spectra. ${fileName ?? `The ${app} file`} ${where ?? ""} doesn't have the latest changes.`.replace(/\s+/g, " ");
    }
    if (state === "problem" && input.fileProblem && input.presentation.key !== "error") {
      return `Saved in Spectra. ${input.fileProblem.message}${input.fileProblem.retrying ? " Trying again." : ""}`;
    }
    if (state === "syncing") {
      if (input.incoming && !input.nativeActivity)
        return input.incoming === "file"
          ? `Bringing in what changed in ${fileName ?? fileHome(input) ?? "the file"}.`
          : "Bringing in what changed on your other devices.";
      return fileName
        ? `Bringing ${fileName} ${where ?? `on ${computer}`} up to date.`
        : "Bringing the desktop copy up to date.";
    }
    if (state === "waitingOffice") {
      return `${app} has this file open. Spectra saves it as soon as ${app} lets go of it.`;
    }
    if (state === "versions") {
      if (input.draftReview && !input.nativeConflict)
        return `The same words changed here and ${input.officeApplication ? `in ${input.officeApplication}` : "somewhere else"}. Nothing was overwritten: choose which to keep.`;
      if (input.nativeConflict && input.conflictParagraphs)
        return input.conflictParagraphs === 1
          ? `One paragraph changed here and in ${app}. Nothing was overwritten: both versions are shown where it is, so choose there.`
          : `${input.conflictParagraphs} paragraphs changed here and in ${app}. Nothing was overwritten: both versions are shown where each one is, so choose there.`;
      return input.nativeConflict
        ? `This artifact changed here and in ${app}. Nothing was overwritten: choose the version to keep.`
        : "This artifact changed in two places. Nothing was overwritten: choose the version to keep.";
    }
    return input.presentation.detail;
  })();

  const facts: ArtifactStatus["facts"] = [];
  if (ago) facts.push({ label: "Last saved", value: ago });
  if (fileName) facts.push({ label: "Desktop file", value: fileName });
  if (where) {
    const place = `${computer.charAt(0).toUpperCase()}${computer.slice(1)}`;
    facts.push({ label: "Where", value: trail ? `${place} · ${trail}` : place });
  }
  if (input.unwritten)
    facts.push({ label: `Can't be in ${app}`, value: input.unwritten === 1 ? "1 change, kept in Spectra" : `${input.unwritten} changes, kept in Spectra` });
  if (state === "waitingOffice") facts.push({ label: "In use", value: `Open in ${app} on this computer` });

  const actions: ArtifactStatusAction[] = [];
  const offer = (kind: ArtifactStatusActionKind, label: string) => {
    if (can[kind] && !actions.some((action) => action.kind === kind)) actions.push({ kind, label });
  };
  if (state === "versions") {
    // Looking comes first: nothing is lost by it. One version for everything is the shortcut under it.
    if (input.draftReview) offer("review-draft", "Review the draft");
    else offer("compare", input.conflictParagraphs ? (input.conflictParagraphs === 1 ? "Show it" : "Show the next one") : "Compare");
    if (input.nativeConflict) {
      offer("keep-spectra", "Use Spectra's version");
      offer("keep-office", `Use ${app}'s version`);
    }
  }
  if (state === "fileBehind") offer("retry", `Update the ${app} file`);
  else if (state === "problem" && input.fileProblem) offer("retry", "Try again");
  if (input.presentation.action?.kind === "put-back") offer("put-back", input.presentation.action.label);
  if (input.presentation.action?.kind === "retry") offer("retry", input.presentation.action.label);
  if (input.presentation.action?.kind === "sign-in") offer("sign-in", input.presentation.action.label);
  if (input.presentation.action?.kind === "reconnect") offer("reconnect", input.presentation.action.label);
  if (input.presentation.action?.kind === "review-conflict") offer("compare", "Compare");
  if (local && input.officeApplication) offer("open-in-office", `Open in ${app}`);
  if (local) offer("show-in-folder", "Show in folder");
  offer("history", "Version history");

  return {
    state,
    glyph: GLYPH[state],
    // The work is safe in Spectra when only its file is behind, so that is never the red of a failure.
    hue: state === "problem" && (input.fileProblem && input.presentation.key !== "error" || retrying(input.replicas)) ? "var(--warning)" : HUE[state],
    words: wordsOf(state, input),
    running: state === "saving" || state === "syncing" || (state === "problem" && (retrying(input.replicas) || Boolean(input.fileProblem?.retrying))),
    sentence,
    facts,
    actions,
  };
}

/** The life moment a change of state earns (LIFE.md verbs, MOTION.md budgets). */
export type StatusMoment = "settle" | "alarm" | "attention" | null;

export function statusMoment(previous: ArtifactStatusState | null, next: ArtifactStatusState): StatusMoment {
  if (previous === null || previous === next) return null;
  if (next === "saved" && (previous === "saving" || previous === "syncing" || previous === "waitingOffice")) return "settle";
  if (next === "problem" || next === "versions") return "alarm";
  if (next === "waitingOffice") return "attention";
  return null;
}
