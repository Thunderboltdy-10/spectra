import { readConvexError } from "../../../../shared/convex-error.mjs";
/**
 * One public-language map for sync, Bridge, native, and dock failures (CANON R13).
 * Machine tokens, enum values, and stack fragments never reach a person.
 */

const CODE_MESSAGES: Array<{ test: RegExp; message: (app: string) => string }> = [
  {
    test: /AUTHORITY_PROHIBITED/i,
    message: () =>
      "That action is not something Spectra can do on your behalf.",
  },
  {
    test: /NATIVE_PROMOTION_CONFLICT/i,
    message: () => "Both copies changed. Nothing overwritten.",
  },
  {
    test: /NATIVE_PROMOTION_PROTECTED/i,
    message: () => "Spectra can read this original but will not change it.",
  },
  {
    test: /NATIVE_PROMOTION_CLOUD_ONLY/i,
    message: () =>
      "This file lives on your computer. The change goes in once Spectra for desktop is back.",
  },
  {
    test: /NATIVE_PROMOTION_UNCHANGED|NATIVE_PROMOTION_REFUSED|NATIVE_PROMOTION_FAILED/i,
    message: (app) =>
      `The ${app} file did not receive that change, so Spectra did not keep it in the live document.`,
  },
  {
    test: /NATIVE_MATERIALIZE_SKIPPED|NATIVE_VERIFY_FAILED/i,
    message: (app) =>
      `Spectra saved the edit. The ${app} file on this computer was not updated.`,
  },
  {
    test: /LOCAL_REPLICA_UNAVAILABLE|LOCAL_REPLICA_MISSING/i,
    message: (app) =>
      `Spectra saved your edit. The ${app} file on this computer was not updated because this file is not open as a local copy. Open it from Library while Bridge is connected, or keep working here.`,
  },
  {
    test: /not-on-this-computer/i,
    message: () =>
      "This file isn't on the computer running Spectra for desktop.",
  },
  {
    test: /NATIVE_PAYLOAD_UNAVAILABLE/i,
    message: (app) =>
      `Spectra saved your edit. The original ${app} file could not be read, so the copy on disk was left unchanged.`,
  },
  {
    test: /PPTX_NOTES_PART_MISSING|no notes page/i,
    message: () =>
      "Speaker notes are saved in Spectra, but this PowerPoint has no notes page for that slide, so they stay out of the file.",
  },
  {
    test: /PRESERVATION|preserved part/i,
    message: (app) =>
      `Spectra kept a part of this ${app} file untouched because rewriting it would change something Spectra does not edit. Your Spectra copy still has your change.`,
  },
  {
    test: /AI_ARTIFACT_CONNECTION_CLOSED|AI_ARTIFACT_CONNECT_TIMEOUT/i,
    message: () =>
      "The connection dropped before that change finished. Your draft is still here; try again.",
  },
  {
    test: /AI_ARTIFACT_REGION_QUEUED/i,
    message: () =>
      "Someone else is editing this part. Your change waits so nothing is overwritten.",
  },
  {
    test: /BadJsonBody|length limit exceeded|too many bytes/i,
    message: () =>
      "This file is too big to copy in one go. It's still on your computer: open a smaller part, or keep working in the original.",
  },
  {
    test: /too big: expected array|array must contain at most/i,
    message: () =>
      "This change covers more of the workbook than one save can write. Change a smaller region and try again.",
  },
  {
    test: /AI_ARTIFACT_SCHEMA_INVALID|invalid input|expected number/i,
    message: () =>
      "Something in this draft isn't finished, so it can't sync yet. Your work here is kept.",
  },
  {
    test: /COLLABORATION_CONNECT_TIMEOUT|COLLABORATION_SYNC_TIMEOUT|COLLABORATION_NOT_SYNCHRONIZED|COLLABORATION_NOT_AVAILABLE|ARTIFACT_LIVE_MODEL_UNAVAILABLE|ARTIFACT_LIVE_MODEL_UNINITIALIZED/i,
    message: () =>
      "Saving is slow right now. Your edits are kept here and save on their own once Spectra reconnects.",
  },
  {
    test: /COLLABORATION_ACCESS_LOST|COLLABORATION_READ_ONLY/i,
    message: () =>
      "Your access changed before this edit could sync.",
  },
  {
    test: /BRIDGE_CREDENTIAL_INVALID|device-revoked/i,
    message: () =>
      "This computer isn't connected to Spectra any more. Connect it again in Devices to keep files here.",
  },
  {
    test: /AUTH_OPERATOR_MANAGE_REQUIRED|Re-enter this school with manage access/i,
    message: () =>
      "This operator session is read-only. End it and enter again with manage access to make changes.",
  },
  {
    test: /AUTH_SCHOOL_ADMIN_REQUIRED/i,
    message: () =>
      "School administrator access is required for this change.",
  },
  {
    test: /AUTH_NOT_SIGNED_IN|not authenticated/i,
    message: () =>
      "You're offline, or Spectra couldn't confirm you're signed in. Keep working; it catches up later.",
  },
  {
    test: /could not find public function|discoverResourcesPage|presentationsForAccount|bridgeSync:/i,
    message: () =>
      "Spectra couldn't read this folder just now. Nothing on your computer changed.",
  },
  {
    test: /provider-managed folder|conflict windows may be wider/i,
    message: () =>
      "Another app also syncs this folder, so clashes can take longer to show.",
  },
  {
    test: /failed to fetch|networkerror|load failed|econnrefused/i,
    message: () =>
      "Spectra for desktop isn't reachable. Your changes wait safely until it is.",
  },
  {
    test: /port .+ unavailable|address already in use|os error 10048/i,
    message: () =>
      "Another app is using Spectra for desktop's connection. Close it, then try again.",
  },
  {
    test: /write-expired|write-failed/i,
    message: () => "The save did not finish. Try again.",
  },
  {
    test: /folder-paused/i,
    message: () =>
      "This folder is paused. The change saves when you resume it.",
  },
  {
    test: /office-locked/i,
    message: (app) =>
      `${app} still has this file open. Close it there, then try again.`,
  },
  {
    test: /stale-revision|external-save-during-write|readback-revision-mismatch/i,
    message: () =>
      "The file changed while saving. Nothing was overwritten.",
  },
  {
    test: /target-unavailable|mount-detached|mount-unavailable/i,
    message: () =>
      "That folder isn't on this computer right now.",
  },
  {
    test: /payload-unavailable|replica-payload-missing|replica-payload-unverified/i,
    message: () =>
      "Spectra couldn't read the saved file, so this copy wasn't updated.",
  },
  {
    test: /STORAGE_STRATEGY_(?:LOCAL_NOT_VERIFIED|RECONCILIATION_REQUIRED|PENDING_CHANGES)/,
    message: () =>
      "The file and Spectra's copy are still catching up. Try again once the file is saved.",
  },
  {
    test: /STORAGE_STRATEGY_LOCAL_TARGET_REQUIRED/,
    message: () => "Add a folder on Devices first, so the file has somewhere to go.",
  },
  {
    test: /STORAGE_STRATEGY_CLOUD|MOUNT_NOT_ACTIVE/,
    message: () => "Open Spectra for desktop on the computer that has this file, then try again.",
  },
  {
    test: /ONENOTE_NOT_A_FILE/,
    message: () => "This page is kept in OneNote, so it has no file to store.",
  },
  {
    test: /ONENOTE_STAYS_ON_COMPUTER/,
    message: () => "OneNote notebooks stay in OneNote on your computer. Spectra opens their pages from there.",
  },
  {
    test: /strategy-transition-failed|strategy-transition-expired/i,
    message: () =>
      "The last storage change didn't finish. The file on your computer is still there.",
  },
  {
    test: /restoring-from-cloud/i,
    message: () => "Spectra is restoring this file from the copy in Spectra.",
  },
  {
    test: /protected-original/i,
    message: () =>
      "Spectra can read this original file but will not change it until you choose otherwise.",
  },
  {
    test: /CONFLICT_RESOLUTION_WRITE_REQUIRED/i,
    message: (app) =>
      `Spectra could not attach Keep Spectra to a ${app} file update. Nothing was overwritten. Try again.`,
  },
  {
    test: /NATIVE_RECONCILIATION_BUSY|NATIVE_RECONCILIATION_STALE/i,
    message: (app) =>
      `Spectra is still taking in the last ${app} save. Nothing was lost; choose again in a moment.`,
  },
  {
    test: /EXTERNAL_NATIVE_BASE_CHANGED/i,
    message: (app) =>
      `The ${app} file changed again while you chose. Nothing was overwritten; look over the changes once more.`,
  },
  {
    // The clash was asked about a save that has moved on: reading it again is what helps.
    test: /EXTERNAL_(RECEIPT_MISSING|RECEIPT_MISMATCH|OPERATION_NOT_FOUND|REVISION_CHANGED)|CONFLICT_RECONCILIATION_REQUIRED/i,
    message: (app) =>
      `The ${app} file changed again since this was asked. Nothing was overwritten; look over the changes once more.`,
  },
  {
    test: /EXTERNAL_(BASE_)?PAYLOAD_(UNVERIFIED|UNAVAILABLE)|CONFLICT_(LOCAL|SPECTRA)_PAYLOAD_UNVERIFIED/i,
    message: (app) =>
      `Spectra doesn't have this version of the ${app} file yet. It comes in once the computer that has it is online.`,
  },
  {
    test: /MATERIALIZATION_BASE_STALE/i,
    message: (app) =>
      `The ${app} file changed again while Spectra was saving. Nothing was overwritten.`,
  },
];

const REPLICA_STATE_WORDS: Record<string, string> = {
  current: "Up to date",
  ahead: "Has newer edits",
  behind: "Waiting for the latest copy",
  diverged: "Changed in both places",
  pending: "Saving",
  error: "Could not update",
  unavailable: "Not available here",
};

function rawText(error: unknown): string {
  if (typeof error === "string") return error;
  // A redacted Convex failure keeps its words only in ConvexError data.
  if (error instanceof Error) return readConvexError(error).message || error.message;
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error ?? "");
}

function stripInternalNoise(raw: string): string {
  return raw
    .replace(/\[Request ID:[^\]]*\]/gi, "")
    .replace(/Request ID:\s*[A-Za-z0-9_-]+/gi, "")
    .replace(/['`][a-zA-Z][a-zA-Z0-9]*:[a-zA-Z0-9_]+['`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Cloud listing failed; the folder itself is not broken. */
export function isCloudDiscoveryFailure(error: unknown): boolean {
  const raw = rawText(error);
  if (/AUTH_NOT_SIGNED_IN/i.test(raw)) return false;
  return /could not find public function|discoverResourcesPage|presentationsForAccount|bridgeSync:/i.test(
    raw,
  );
}

/** Words for a replica state. Never the enum itself. */
export function humanizeReplicaState(state: string): string {
  return REPLICA_STATE_WORDS[state] ?? "Needs attention";
}

/** Words for a stored unavailable reason. Never the raw token. */
export function humanizeUnavailableReason(reason: string | undefined): string {
  if (!reason?.trim()) return "That computer or folder isn't available.";
  return humanizePublicFailure(reason);
}

/** A fault inside Spectra itself: nothing the student did, and nothing lost. */
const INTERNAL_FAILURE = "Something went wrong in Spectra. Your work here is safe; try again.";
/** What a production server says when it keeps the reason to itself. */
const REDACTED = /^(\[[^\]]*\]\s*)*(server error|internal server error)\.?(\s+called by client)?$/i;

/**
 * Turns any thrown value, stored error code, or dock failure string into a
 * sentence a student can act on. Unknown SNAKE_CASE tokens never pass through.
 */
export function humanizePublicFailure(
  error: unknown,
  application = "Office",
): string {
  const raw = rawText(error).trim();
  const app = application.trim() || "Office";
  // A failure the server hid from us has no words worth showing.
  if (REDACTED.test(raw)) return INTERNAL_FAILURE;
  if (/\btimed out\b/i.test(raw)) return "Spectra took too long to answer. Try again in a moment.";
  for (const entry of CODE_MESSAGES) {
    if (entry.test.test(raw)) return entry.message(app);
  }
  if (isCloudDiscoveryFailure(raw)) {
    return "Spectra couldn't read this folder just now. Nothing on your computer changed.";
  }
  // "CODE: A sentence." is a refusal written for the person: keep the sentence.
  const worded = raw.match(/^[A-Z][A-Z0-9_]{3,}:\s*([A-Z].{8,})$/);
  if (worded && !/[A-Z]{3,}_[A-Z0-9_]{3,}/.test(worded[1])) return worded[1].trim();
  if (!raw || /^[A-Z][A-Z0-9_]{4,}$/.test(raw) || /[A-Z]{3,}_[A-Z0-9_]{3,}/.test(raw)) {
    return /BRIDGE|REPLICA|MOUNT|FILE|NATIVE|PAYLOAD|LOCAL|FOLDER|DEVICE/.test(raw)
      ? "Spectra couldn't reach this file. Open Spectra for desktop on the computer that has it, then try again."
      : INTERNAL_FAILURE;
  }
  if (
    /typeerror|referenceerror|syntaxerror|work_yjs_|stack trace|\.tsx?:\d+|cannot read propert|json\.stringify|could not safely complete/i.test(
      raw,
    )
  ) {
    return INTERNAL_FAILURE;
  }
  const stripped = stripInternalNoise(raw)
    .replace(/\b[A-Z][A-Z0-9_]{5,}\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (/convex|public function|request id/i.test(stripped)) {
    return "Spectra couldn't read this folder just now. Nothing on your computer changed.";
  }
  return stripped || INTERNAL_FAILURE;
}

export function humanizeNativeError(error: unknown, application = "Office"): string {
  const raw = rawText(error);
  if (
    REDACTED.test(raw.trim()) ||
    /LOCAL_REPLICA|NATIVE_PAYLOAD|PPTX_NOTES_PART|PRESERVATION|preserved part/i.test(
      raw,
    ) ||
    !raw.trim() ||
    /^[A-Z][A-Z0-9_]{4,}$/.test(raw.trim())
  ) {
    return humanizePublicFailure(error, application);
  }
  if (/typeerror|referenceerror|cannot read propert|stack trace|\.tsx?:\d+/i.test(raw)) {
    return `Spectra saved your edit. The ${application.trim() || "Office"} file on this computer could not be updated.`;
  }
  const stripped = raw.replace(/\b[A-Z][A-Z0-9_]{5,}\b/g, "").replace(/\s+/g, " ").trim();
  return (
    stripped ||
    `Spectra saved your edit. The ${application.trim() || "Office"} file on this computer could not be updated.`
  );
}

export function isMachineToken(value: string | undefined): boolean {
  const raw = value?.trim() ?? "";
  return (
    !raw ||
    /^[A-Z][A-Z0-9_]{4,}$/.test(raw) ||
    /[A-Z]{3,}_[A-Z0-9_]{3,}/.test(raw)
  );
}
