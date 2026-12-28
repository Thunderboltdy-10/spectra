import { authorizedBridgeRequest } from "../../bridge/client";

/*
 * What Spectra for desktop says about Code (bridge-core/src/code/model.rs and
 * wire.rs). Everything goes between this page and this computer; none of it
 * passes through Spectra's servers.
 */

export type CodeAgent = "codex" | "claude";
export type CodeMode = "ask" | "edits" | "plan";
export type CodeStatus = "idle" | "working" | "waiting";
export type CodePlace = "folder" | "copy";

export type CodeProject = { id: string; name: string; path: string; addedAt: number; library?: string | null; shows?: string | null; backup?: CodeBackup | null };

/** `large`: files left out for their size. */
export type CodeBackup = { at: number | null; files: number; large: string[] };

export type CodeThread = {
  id: string;
  projectId: string;
  agent: CodeAgent;
  title: string;
  model: string | null;
  effort: string | null;
  mode: CodeMode;
  place: CodePlace;
  branch: string | null;
  status: CodeStatus;
  createdAt: number;
  updatedAt: number;
};

export type CodeFileEdit = { path: string; diff: string };
export type CodeQuestion = { question: string; choices: Array<{ label: string; about?: string }>; several: boolean };
export type CodeAsk = { what: "command" | "edit" | "plan" | "question" | "other"; reason?: string; keep: boolean; questions?: CodeQuestion[] };

export type CodeItem = {
  id: string;
  kind: "user" | "reply" | "thinking" | "step" | "ask" | "note";
  state: "running" | "waiting" | "done" | "failed" | "allowed" | "denied";
  at: number;
  order: number;
  endedAt?: number;
  tool?: "command" | "edit" | "read" | "search" | "web" | "agent" | "other";
  title?: string;
  text?: string;
  files?: CodeFileEdit[];
  ask?: CodeAsk;
};

export type CodeSettings = { model: string | null; effort: string | null; mode: CodeMode };
export type CodeDecision = "allow" | "allow-thread" | "deny";
export type CodeChangedFile = { path: string; kind: "added" | "changed" | "removed"; added: number | null; removed: number | null };
export type CodeLook = { git: boolean; branch: string | null; copies: boolean };

/** Where files and terminals are: the project's folder, or a thread's separate copy of it. */
export type CodeAt = { project: string } | { thread: string };
export type CodeEntry = { name: string; folder: boolean; ignored: boolean; away: boolean };
export type CodeListing = { entries: CodeEntry[]; leftOut: number; stamp: string };
export type CodeOpened = { is: "text"; text: string; version: string; stamp: string } | { is: "binary" | "large"; size: number; stamp: string };
export type CodeSaved = { is: "done"; version: string; stamp: string } | { is: "changed"; now: CodeOpened } | { is: "gone" };
export type CodeTerminal = { id: string; name: string };

export const atKey = (at: CodeAt) => ("project" in at ? `project:${at.project}` : `thread:${at.thread}`);

/** What happens, as it happens. `seq` counts up, so what was already read is known. */
export type CodeEvent =
  | { is: "thread"; seq: number; thread: CodeThread }
  | { is: "thread-gone"; seq: number; threadId: string }
  | { is: "project"; seq: number; project: CodeProject }
  | { is: "project-gone"; seq: number; projectId: string }
  | { is: "item"; seq: number; threadId: string; item: CodeItem }
  | { is: "more"; seq: number; threadId: string; id: string; text: string }
  /** Files and folders on the page that are no longer as it knows them. */
  | { is: "files"; at: string; now: Record<string, string> }
  | { is: "ready" }
  | { is: "watching"; threadId: string | null }
  | { is: "missed" };

type Asks = {
  state: { with: object; gives: { projects: CodeProject[]; threads: CodeThread[]; seq: number } };
  "add-project": { with: object; gives: { project: CodeProject | null } };
  "remove-project": { with: { projectId: string }; gives: { left: string[] } };
  /** `shows`: empty puts back what is shown by itself. */
  "set-project": { with: { projectId: string; library?: string; shows?: string }; gives: { project: CodeProject } };
  "keep-backup": { with: { projectId: string; on: boolean }; gives: { project: CodeProject } };
  pack: { with: { projectId: string; begin: boolean }; gives: { is: "same" } | { is: "pack"; pack: string; begins: boolean; ends: boolean; files: number; large: string[] } };
  packed: { with: { projectId: string }; gives: { project: CodeProject } };
  "bring-back": { with: { name: string }; gives: { id: string | null } };
  "bring-pack": { with: { id: string; pack: string }; gives: object };
  "bring-done": { with: { id: string }; gives: { project: CodeProject } };
  look: { with: { projectId: string }; gives: CodeLook };
  create: { with: { thread: CodeSettings & { projectId: string; agent: CodeAgent; place: CodePlace; text: string } }; gives: { thread: CodeThread } };
  send: { with: { threadId: string; text: string }; gives: object };
  set: { with: { threadId: string; set: { title?: string; settings?: CodeSettings } }; gives: object };
  stop: { with: { threadId: string }; gives: object };
  answer: { with: { threadId: string; askId: string; decision: CodeDecision; answers?: Record<string, string> }; gives: object };
  delete: { with: { threadId: string }; gives: { left: string | null } };
  read: { with: { threadId: string; before?: number }; gives: { thread: CodeThread; items: CodeItem[]; more: boolean; seq: number } };
  /** `files` is null where the folder has no git to compare with. */
  changes: { with: { threadId: string }; gives: { files: CodeChangedFile[] | null } };
  patch: { with: { threadId: string; path: string }; gives: { diff: string | null } };
  list: { with: { at: CodeAt; path: string; all: boolean }; gives: CodeListing };
  find: { with: { at: CodeAt; query: string; all: boolean }; gives: { paths: string[] } };
  open: { with: { at: CodeAt; path: string }; gives: CodeOpened };
  /** Over the version that was read. Without one, only where there is no file yet. */
  save: { with: { at: CodeAt; path: string; version: string | null; text: string }; gives: CodeSaved };
  terminals: { with: { at: CodeAt }; gives: { terminals: CodeTerminal[] } };
  /** Null when the person said no on this computer. */
  "open-terminal": { with: { at: CodeAt; cols: number; rows: number }; gives: { terminal: CodeTerminal | null } };
  "close-terminal": { with: { terminal: string }; gives: object };
};

/** A person takes their time in a folder picker, and a large project takes some to copy. */
const PATIENT_MS = 10 * 60_000;
const USUAL_MS = 20_000;

/** This browser has no session with Spectra for desktop: it isn't running, or was disconnected. */
export class CodeAway extends Error {}

export async function askCode<K extends keyof Asks>(what: K, input: Asks[K]["with"]): Promise<Asks[K]["gives"]> {
  const patient = what === "add-project" || what === "create" || what === "remove-project" || what === "delete" || what === "changes" || what === "patch" || what === "open-terminal" || what === "pack" || what === "bring-back" || what === "bring-pack" || what === "bring-done";
  const response = await authorizedBridgeRequest(
    "/v1/code",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ do: what, ...input }) },
    patient ? PATIENT_MS : USUAL_MS,
  ).catch((error: unknown) => {
    // Nothing there to answer, or not in time, is not an answer about what was asked.
    if (error instanceof TypeError || error instanceof DOMException) throw new CodeAway("Spectra for desktop isn’t answering.");
    throw error;
  });
  if (!response) throw new CodeAway("Spectra for desktop isn’t connected to this browser.");
  return (await response.json()) as Asks[K]["gives"];
}
