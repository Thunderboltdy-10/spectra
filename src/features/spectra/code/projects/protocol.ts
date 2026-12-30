import type { ComputerRow } from "../../../../../shared/code-usage";
import { authorizedBridgeRequest } from "../../bridge/client";

/*
 * What Spectra for desktop says about Code (bridge-core/src/code/model.rs and
 * wire.rs). On the computer itself everything goes between this page and it,
 * and none of it passes through Spectra's servers. A project on another
 * computer of the person is asked about there, through the hub (`afar/`).
 */

/** How freely it works: asks before it changes anything, works by itself and asks before what is risky, or only reads and plans. */
export type CodeMode = "ask" | "edits" | "plan";

export type CodeProject = { id: string; name: string; path: string; addedAt: number; library?: string | null; shows?: string | null; backup?: CodeBackup | null };

/** `large`: files left out for their size. */
export type CodeBackup = { at: number | null; files: number; large: string[] };

export type CodeChangedFile = { path: string; kind: "added" | "changed" | "removed"; added: number | null; removed: number | null };

/** Where files and terminals are: the project's folder, or a separate copy of it. */
export type CodeAt = { project: string } | { copy: CodeWhere };
export type CodeEntry = { name: string; folder: boolean; ignored: boolean; away: boolean };
export type CodeListing = { entries: CodeEntry[]; leftOut: number; stamp: string };
export type CodeOpened = { is: "text"; text: string; version: string; stamp: string } | { is: "binary" | "large"; size: number; stamp: string };
export type CodeSaved = { is: "done"; version: string; stamp: string } | { is: "changed"; now: CodeOpened } | { is: "gone" };
export type CodeTerminal = { id: string; name: string };
export type CodeDevice = { id: string; name: string; at: number; seen: number };

/* ------------------------------------------ A project itself (code/work.rs) */

/** What a project is, and how it starts. `page`: a plain page, which needs no command. */
export type CodeAbout = { kind: string; start: string | null; page: string | null; look?: CodeLook };
/** What it looks like from outside: its main file as the lengths of its words, line by line, and its page's colours and title (code/look.rs). */
export type CodeLook = { lines: number[][]; language: string; ground: string | null; colors: string[]; title: string | null };
/** Its app, running or just ended. `framed`: it lets itself be shown inside Spectra. */
export type CodeApp = { state: "starting" | "running" | "window" | "ended" | "failed"; command: string | null; address: string | null; port: number | null; framed: boolean; startedAt: number; tail: string };
export type CodeRepo = { git: boolean; branch: string | null; branches: string[]; begun: boolean; remote: string | null; ahead: number | null; behind: number | null; changed: number; alone: boolean };
/** The project's folder, or a separate copy of it. */
export type CodeWhere = { projectId: string; copyId?: string };

/** What the person has said about being asked, for one project on this computer. `kept`: what isn't asked any more. */
export type CodeRules = { neverAsk: boolean; fullAccess?: boolean; kept: Array<{ key: string; label: string; at: number }> };

type Works = {
  "new-project": { with: { name: string }; gives: { project: CodeProject } };
  apps: { with: object; gives: { kinds: Record<string, CodeAbout>; live: Record<string, CodeApp> } };
  app: { with: { projectId: string }; gives: { about: CodeAbout; app: CodeApp | null } };
  /** `app` is null when the person said no on this computer. */
  "start-app": { with: { projectId: string; command?: string }; gives: { about: CodeAbout; app: CodeApp | null } };
  "stop-app": { with: { projectId: string }; gives: object };
  repo: { with: { place: CodeWhere }; gives: CodeRepo };
  branch: { with: { place: CodeWhere; name: string; new?: boolean }; gives: CodeRepo };
  /** Since the last commit. `files` is null without git. */
  changes: { with: { place: CodeWhere }; gives: { files: CodeChangedFile[] | null } };
  patch: { with: { place: CodeWhere; path: string }; gives: { diff: string } };
  copy: { with: { projectId: string; copyId: string }; gives: { copyId: string } };
  "bring-in": { with: { projectId: string; copyId: string }; gives: { files: string[]; both: string[] } };
  /** `known` is false where nothing was pictured: the message changed no files here. */
  undo: { with: { threadId: string; messageId: string; /** Only says what would be taken back. */ look?: boolean }; gives: { back: string[]; left: string[]; known: boolean } };
};

/** The project itself, on this computer: its app, its git, its copies. */
export async function askWork<K extends keyof Works>(what: K, input: Works[K]["with"], options?: AskOptions): Promise<Works[K]["gives"]> {
  return (await askCode("work", { ask: { do: what, ...input } }, options)) as Works[K]["gives"];
}

export const atKey = (at: CodeAt) => ("project" in at ? `project:${at.project}` : `copy:${at.copy.copyId ?? at.copy.projectId}`);

/** What happens, as it happens. `seq` counts up, so what was already read is known. Conversations from before tell more, which this page leaves alone. */
export type CodeEvent =
  | { is: "project"; seq: number; project: CodeProject }
  | { is: "project-gone"; seq: number; projectId: string }
  | { is: "app"; seq: number; projectId: string; app: CodeApp | null }
  /** Files and folders on the page that are no longer as it knows them. */
  | { is: "files"; at: string; now: Record<string, string> }
  | { is: "ready" }
  | { is: "missed" };

type Asks = {
  state: { with: object; gives: { projects: CodeProject[]; seq: number } };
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
  /** Desktop apps from before refuse these three. */
  rules: { with: { projectId: string }; gives: CodeRules };
  "forget-rule": { with: { projectId: string; key: string }; gives: CodeRules };
  /** Turning it on is asked again in the desktop app's own window. A no there answers `neverAsk: false`. */
  "never-ask": { with: { projectId: string; on: boolean }; gives: CodeRules };
  /** Full access to this computer. Said without `on`, it only tells. Turning it on is asked again in the desktop app's own window. */
  "full-access": { with: { on?: boolean }; gives: { on: boolean } };
  /** Devices elsewhere that were let in on this computer. */
  devices: { with: object; gives: { devices: CodeDevice[] } };
  "forget-device": { with: { id: string }; gives: { devices: CodeDevice[] } };
  /** Folders on another computer, inside the person's own. Only from a device that was let in. */
  folders: { with: { at: string }; gives: { folders: string[]; fits: boolean } };
  "add-folder": { with: { at: string }; gives: { project: CodeProject } };
  trust: { with: { name: string }; gives: { trusted: boolean } };
  /** What the person says next, under a fingerprint only this page can answer to (code/say.ts). */
  "go-ahead": { with: { id: string }; gives: object };
  work: { with: { ask: { do: string } & object }; gives: object };
  list: { with: { at: CodeAt; path: string; all: boolean }; gives: CodeListing };
  find: { with: { at: CodeAt; query: string; all: boolean }; gives: { paths: string[] } };
  open: { with: { at: CodeAt; path: string }; gives: CodeOpened };
  /** Over the version that was read. Without one, only where there is no file yet. */
  save: { with: { at: CodeAt; path: string; version: string | null; text: string }; gives: CodeSaved };
  terminals: { with: { at: CodeAt }; gives: { terminals: CodeTerminal[] } };
  /** Null when the person said no on this computer. */
  "open-terminal": { with: { at: CodeAt; cols: number; rows: number }; gives: { terminal: CodeTerminal | null } };
  "close-terminal": { with: { terminal: string }; gives: object };
  /** What Codex and Claude Code were used for on this computer, as numbers. `on` turns the counting on or off. */
  "computer-usage": { with: { on?: boolean }; gives: { on: boolean; reading?: { done: number; all: number } | null; hours?: ComputerRow[] } };
};

/** A person takes their time in a folder picker, and a large project takes some to copy. */
const PATIENT_MS = 10 * 60_000;
const USUAL_MS = 20_000;

/** This browser has no session with Spectra for desktop: it isn't running, or was disconnected. */
export class CodeAway extends Error {}

/** `computer`: another computer to ask, or null for this one. Without it, the project says where. */
export type AskOptions = { computer?: string | null };
type AfarWay = (what: string, input: Record<string, unknown>, options: AskOptions) => Promise<unknown> | null;
let afarWay: AfarWay | null = null;
/** Set by `afar/computers.ts`, which knows the person's other computers. */
export const setAfarWay = (way: AfarWay) => void (afarWay = way);

/** The project a question is about, wherever it says so. */
export function projectAsked(input: Record<string, unknown>): string | undefined {
  type About = { projectId?: string; place?: CodeWhere; at?: CodeAt; ask?: About };
  const { projectId, place, at, ask } = input as About;
  if (ask) return projectAsked(ask);
  return projectId ?? place?.projectId ?? (at ? ("project" in at ? at.project : at.copy.projectId) : undefined);
}

export async function askCode<K extends keyof Asks>(what: K, input: Asks[K]["with"], options: AskOptions = {}): Promise<Asks[K]["gives"]> {
  const elsewhere = afarWay?.(what, input as Record<string, unknown>, options);
  if (elsewhere) return (await elsewhere) as Asks[K]["gives"];
  const patient = what === "work" || what === "add-project" || what === "remove-project" || what === "open-terminal" || what === "never-ask" || what === "full-access" || what === "pack" || what === "bring-back" || what === "bring-pack" || what === "bring-done";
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
