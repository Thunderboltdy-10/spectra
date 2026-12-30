import type { MemoryChange, MemoryChangeResult } from "../../../../../shared/memory-files";
import type { ArtifactTypeKey } from "../../artifacts/types";
import type { AgentBenchState } from "./agent-bench";
import type { AgentCompilationState } from "./agent-compilation";
import type { AgentReleaseState } from "./agent-releases";
import type { CommentRow } from "./comments";
import type { EmbedRow } from "./embeds";
import type { IncomingInvitation, SharedKind, SharingState } from "./sharing";
import type { SuggestedChange } from "../../../../../shared/suggested-edits";
import type { VersionRow } from "./versions";
import type { ScheduleLine } from "../../../../../convex/schedules";
import type { DrawnFigure } from "./authoring/word-figures";
import type { DeviceAnswer, DeviceAsk } from "../../device-jobs/types";
import type { KeptPicture } from "../../pictures/place-picture";
import type { PermissionArea } from "../../settings/schema/ai-permissions";
import type { HarnessContentPart, ToolContext, ToolOutcome } from "./types";
import type { FamilyList } from "../../../../../shared/model-families";
import type { ModelSettings, readChatModels, Standings } from "../../../../../shared/models";
import type { ThinkingChoices } from "../thinking-levels";

/*
 * The harness talks to Spectra only through this port. The run runtime binds
 * it to Convex and the collaboration rooms; the evals and tests bind it to
 * an in-memory store. Every method is scoped to one user and one run.
 */

export type ArtifactSnapshot = {
  id: string;
  type: ArtifactTypeKey;
  /** Kept as code and only itself: a visual (shared/saved-visual.ts). */
  visual?: boolean;
  title: string;
  /** Current content: the live collaborative state when available. */
  content: unknown;
  summary?: string;
  canEdit: boolean;
  /** Why it cannot be edited when that is not sharing, finishing "*Title* ...". */
  readOnlyReason?: string;
  /** What ManageBac holds about a school task: its brief with links, grade, feedback and what was handed in. */
  schoolDetails?: string;
  /** "Biology / Unit 2", for listings. */
  location?: string;
  updatedAt?: number;
};

export type LibraryItem = {
  id: string;
  kind: "work" | "folder" | "workspace";
  /** Artifact type for work items. */
  type?: string;
  title: string;
  /** The artifact id for work items (what create/edit/read take). */
  artifactId?: string;
  location?: string;
  /** A file Spectra keeps but doesn't author: its extension. */
  format?: string;
  /** Existing storage metadata; does not imply a linked desktop file. */
  onComputer?: boolean;
  updatedAt?: number;
};

/** What a search hit is: a piece of work, a chat, a calendar item, a school record or a memory. */
export type SearchKind = "artifact" | "thread" | "event" | "school";

export type SearchHit = {
  kind: SearchKind;
  /** The item id: an artifact id, thread id, calendar item id, school record id or memory id. */
  id: string;
  title: string;
  /** "Slides", "Document", "Chat", "Calendar event", "School assignment", "Memory". */
  typeLabel: string;
  /** Artifact type (document, presentation, ...), calendar kind or school record type. */
  subtype?: string;
  /** The best matching passage. */
  snippet?: string;
  /** Where the passage is: "Slide 3: Results", "Heading: Methods", "Sheet1 A1:D20". */
  location?: string;
  /** The block, slide, range or card the passage is in. */
  regionId?: string;
  /** Chats: the best matching message. */
  messageId?: string;
  /** The workspace the item lives in, when the user can open it. */
  workspace?: string;
  ownership?: "mine" | "shared" | "school";
  onComputer?: boolean;
  updatedAt?: number;
  /** When it happens: an event start or a due date. */
  timeAt?: number;
};

export type SearchRequest = {
  query: string;
  /** Leave out to search everything. */
  kinds?: SearchKind[];
  limit: number;
};

export type SearchResponse = {
  hits: SearchHit[];
  /** words_only: the query could not be embedded, so only matching words were found. */
  mode: "hybrid" | "words_only";
  /** Why the results may be incomplete. */
  degraded?: "embeddings_not_configured" | "embeddings_unavailable" | "query_too_large" | "index_partial";
};

/** A page found on the web; `picture` is the one the page names for itself, when it has one. */
export type WebResult = { title: string; url: string; snippet: string; publishedAt?: string; picture?: { url: string; alt?: string } };

export type BoardRegionInput = { x: number; y: number; width: number; height: number };
export type BoardPicture = {
  base64: string;
  mime: string;
  /** The part of the board drawn, in board units. */
  frame: BoardRegionInput;
  /** The whole page's extent, in board units; null when it is empty. */
  whole: BoardRegionInput | null;
  /** Picture pixels per board unit. */
  scale: number;
  width: number;
  height: number;
  shown: number;
  ink: number;
};

export type CommandRequest = {
  /** A registered application command, e.g. change_spectra_settings. */
  command: string;
  args: Record<string, unknown>;
  toolCallId: string;
  /** The user (or their stored choice) approved this exact call. */
  approved: boolean;
  /** Part of another step (filing what was just made): nothing to show for it. */
  unseen?: true;
};

export type CommandResult = {
  ok: boolean;
  /** Plain result for the model. */
  content: string;
  uiEvents?: ToolOutcome["uiEvents"];
  /** The command discovered an effect that needs approval (desktop files). */
  pause?: ToolOutcome["pause"];
  /** An artifact edit: the first region it changed. */
  region?: string;
  /** An artifact edit saved in Spectra whose desktop file Bridge has yet to write. */
  desktopFilePending?: boolean;
  /** An artifact edit: the words of each part the linked Office file can't hold, which stays in Spectra. */
  leftOutOfFile?: string[];
};

export type ThreadReadRequest = {
  threadId?: string;
  query?: string;
  /** Read one whole message (from a search hit). */
  messageId?: string;
  /** Read messages older than this message id. */
  before?: string;
  /** Read messages newer than this message id: page on from a passage. */
  after?: string;
  /** With `messageId` of a reply: what was done for it, step by step, instead of its words. */
  steps?: boolean;
  limit?: number;
};

export type SyllabusGuideRequest = { courseId: string; level?: "SL" | "HL"; section?: string };
export type SyllabusGuideRead = { title: string; found: "outline" | "section" | "search" | "none"; text: string };

/** One conversation a passport brings across. */
export type BringConversation = {
  title: string;
  /** Where it got to, so the person can carry on. */
  summary: string;
  app: "ChatGPT" | "Claude" | "Gemini" | "Other";
  /** full: the person chose it. light: the other AI picked it as important. */
  weight: "full" | "light";
  workspaceId?: string;
};

/** A helper of this conversation: one separate job, done beside it (convex/helpers.ts). */
export type HelperRead = {
  name: string;
  /** The last job it was given. */
  task: string;
  /** That job in a few words, for the person. */
  about?: string;
  /** waiting: for a place. asking: for an answer. */
  state: "working" | "waiting" | "asking" | "done" | "stopped";
  /** What it asked. Only the person gives a permission. */
  asks?: { kind: "question" | "permission"; question: string };
  /** Artifacts it may change while it works. */
  edits: string[];
  /** What it came back with. */
  report?: string;
  askedAt: number;
  reportedAt?: number;
};

export type HelpersPort = {
  read(): Promise<HelperRead[]>;
  /** `joined`: it was at it still and takes this in. `waits`: it starts by itself once there is a place. */
  ask(input: {
    name: string;
    task: string;
    about?: string;
    edits?: string[];
    /** In a code project: it changes files, in a copy of its own. */
    files?: boolean;
    then?: string;
    /** The model it answers with (shared/models.ts). Left out: the chat's. */
    model?: string;
    /** Plain gathering or sorting. */
    simple?: boolean;
    /** Messages of the chat it gets word for word: the last few, and those that hold these words. */
    last?: number;
    find?: string;
  }): Promise<{ name: string; came: "joined" | "started" | "waits" }>;
  /** `theirs`: it asked for leave, which only the person gives. */
  answer(input: { name: string; text: string }): Promise<"given" | "missing" | "not-asking" | "theirs">;
  stop(name: string): Promise<"stopped" | "resting" | "missing">;
};

/** All that says which model answers: Settings, this chat's own choice, and what their plans offer and have left. */
export type ModelsRead = { settings: ModelSettings; chat: ReturnType<typeof readChatModels>; standings: Standings; families: FamilyList; thinking: ThinkingChoices };
export type ModelsPort = {
  read(): Promise<ModelsRead>;
  /** The model of each of their latest other chats, newest first. */
  picks(): Promise<Array<{ title: string; main: string }>>;
  /** This chat's own. Null: back to what Settings says. `now`: also for the reply being written. */
  set(patch: { main?: string | null; helpers?: string | null; simple?: string | null }, now: boolean): Promise<void>;
};

/** The person's code projects (convex/codeProjects.ts), for open_code. */
export type CodeProjectsPort = {
  /** One of theirs, by name, by its artifact, or by what its computer calls it. */
  find(ref: string): Promise<{ artifactId: string; title: string; projectId?: string; computer?: string; copyId?: string } | null>;
  /** An opened project has its item in the Library, made now if it is new. */
  keep(project: { projectId: string; name: string; computer: { id?: string; name: string }; artifactId?: string; toolCallId: string }, signal: AbortSignal): Promise<{ artifactId: string; title: string }>;
  /** Which of Codex and Claude could take the work over now. */
  offers(): Promise<Array<{ provider: "codex" | "claude"; label: string }>>;
};

/** What code_project asks of a project. `project` is a name or an artifact id; without it, the one of this conversation. */
export type ProjectAsk = { project?: string } & (
  | { action: "look" | "start" | "stop" }
  | { action: "set_start"; command: string }
  | { action: "branch"; name: string; new?: boolean }
  | { action: "commit"; message: string; paths?: string[] }
  | { action: "bring_in"; helper: string }
);
export type GitHubAsk = {
  action:
    | "repositories" | "bring" | "publish" | "push" | "pull" | "open_pull" | "update_pull" | "pulls" | "checks" | "commits" | "files"
    | "issues" | "issue" | "create_issue" | "update_issue" | "comment" | "make_public" | "make_private" | "merge" | "delete_branch" | "force_push";
  project?: string; repository?: string; query?: string; name?: string; public?: boolean; title?: string; body?: string; into?: string; draft?: boolean;
  number?: number; ref?: string; path?: string; since?: string; state?: "open" | "closed" | "all";
};
/** Where the conversation is: what the computer calls the project that is open, and the computer. */
export type CodeSpot = { openId?: string; computer?: { id?: string; name: string } };
/** Code projects and GitHub (app/api/spectra/run/harness/code-port.ts). Each answers in words for the model, or fails with a sentence. */
export type CodePort = {
  /** This conversation is the chat of a project with a folder. */
  own: boolean;
  project(ask: ProjectAsk, at: CodeSpot): Promise<string>;
  github(ask: GitHubAsk, at: CodeSpot): Promise<string>;
  /** Reading only: the files where the project is, the rest and what can't be reached there from GitHub. */
  read(ask: Pick<GitHubAsk, "project" | "path" | "since"> & { action: "files" | "commits" | "issues" | "checks"; find?: string }): Promise<string>;
};

/** One schedule as the AI reads it (convex/schedules.ts). */
export type ScheduleRead = Omit<ScheduleLine, "id" | "timeZone"> & { id: string; results?: Array<{ at: number; content: string }> };

/** Something of the person's a program should read: `as` is the file name it gets. */
export type DataFileAsk = { id: string; as?: string; sheet?: string };
export type DataFile = { name: string; mediaType: string; bytes: Uint8Array; read: { title: string; id?: string }; /** Something to know about it. */ note?: string };
export type MadeFile = { name: string; mediaType: string; bytes: Uint8Array };

/**
 * A picture to put into an artifact, from where the person has it: a Library file, another
 * artifact, something attached or made in the conversation, an email's file, a link to their
 * Drive, OneDrive or GitHub, or the web. `picture` says which one, where there are several.
 */
export type PictureAsk = { artifactId: string; from: string; picture?: string; alt: string; /** Asked before a web address is loaded (pictures/outside-pictures.ts). */ given?: (address: string) => boolean; /** Where the person turned reading off: nothing is taken from there. */ closed?: readonly PermissionArea[] };
export type BroughtPicture = Omit<KeptPicture, "credit"> & { /** The address it was copied from, when that is the web. */ web?: string; /** It, small, for the AI to see what it put in. */ look?: string };

export interface HarnessBackend {
  /** The user's IANA time zone. */
  readonly timeZone: string;
  getArtifact(id: string, signal: AbortSignal): Promise<ArtifactSnapshot | null>;
  createArtifact(
    input: {
      type: ArtifactTypeKey;
      /** One standalone piece: kept as code, shown as a visual. */
      visual?: boolean;
      title: string;
      content: Record<string, unknown>;
      summary: string;
      workspaceId?: string;
      toolCallId: string;
      /** The person said this one may be kept online while their computer can't be reached. */
      online?: boolean;
      /** Made ready by `beginArtifact`: this fills it. */
      begunId?: string;
    },
    signal: AbortSignal,
  ): Promise<{ id: string; title: string } | { away: "closed" | "missing" }>;
  /**
   * Makes an artifact's page ready before its words are written. Null when it
   * can't be yet (the person has to be asked first).
   */
  beginArtifact?(input: { type: ArtifactTypeKey; title: string; workspaceId?: string }, signal: AbortSignal): Promise<string | null>;
  /** Takes away the pages made ready and never filled, as the run ends. */
  dropBegun?(): Promise<void>;
  updateArtifact(
    input: {
      id: string;
      type: ArtifactTypeKey;
      title?: string;
      content: Record<string, unknown>;
      /** The content this edit was worked out on: what anyone wrote since then stays. */
      read?: unknown;
      toolCallId: string;
      approved: boolean;
      prepareFromLive?: boolean;
    },
    signal: AbortSignal,
  ): Promise<CommandResult | void>;
  /** Puts changes in the artifact for the person to accept or decline, instead of making them. */
  suggestEdits?(input: { id: string; changes: SuggestedChange[]; why?: string }, signal: AbortSignal): Promise<{ offered: number; left: number }>;
  /** Builds a code artifact to see what is wrong with it; null when it does not run as a page. */
  /** Draws a figure as a picture kept with the document, for a Word file, which has no live drawings. */
  drawFigure?(artifactId: string, figure: { title: string; html: string }, signal: AbortSignal): Promise<DrawnFigure>;
  checkCode?(content: unknown): Promise<{ ok: boolean; problems: string[] } | null>;
  listLibrary(
    input: { query?: string; type?: string; folderId?: string; limit: number },
    signal: AbortSignal,
  ): Promise<LibraryItem[]>;
  /** The folders and workspaces at the top of the Library. */
  listPlaces?(signal: AbortSignal): Promise<LibraryItem[]>;
  /** Search by meaning and words across everything the user can open. */
  search(input: SearchRequest, signal: AbortSignal): Promise<SearchResponse>;
  readThread(input: ThreadReadRequest, signal: AbortSignal): Promise<string>;
  /** A Library file Spectra doesn't author (a PDF, a picture), read from its bytes; null when it isn't one. */
  readFile?(id: string, signal: AbortSignal): Promise<{ title: string; parts: HarnessContentPart[] } | { title: string; problem: string } | null>;
  /** A file the user attached earlier in this conversation, opened again; null when there is no such file. */
  readAttachment?(input: { file: string }, signal: AbortSignal): Promise<{ name: string; parts: HarnessContentPart[] } | { missing: string[] }>;
  /** The person's things as files for a program: a sheet as CSV, a stored or attached file as it is. */
  dataFiles?(asks: DataFileAsk[], signal: AbortSignal, closed?: readonly PermissionArea[]): Promise<{ files: DataFile[]; problems: string[] }>;
  /** Copies a picture into an artifact. Throws a sentence that says why it can't. */
  bringPicture?(ask: PictureAsk, signal: AbortSignal): Promise<BroughtPicture>;
  /** Keeps what a program made with the run. The ids, in order; null for one that isn't kept. */
  keepMade?(files: MadeFile[]): Promise<Array<string | null>>;
  /** The words of a file kept so (a figure's drawing, a table), or null. */
  keptText?(id: string, signal: AbortSignal): Promise<string | null>;
  webSearch(input: { query: string; deep?: boolean }, signal: AbortSignal): Promise<WebResult[]>;
  /**
   * Asks the person's own device to do a job and waits: run Python, draw a page, make a
   * file, print (shared/device-jobs.ts). Code the AI wrote runs there and never on the
   * server, where it could reach the server's keys however it is wrapped. With no device
   * it answers in words within seconds.
   */
  device?(ask: DeviceAsk, ctx: Pick<ToolContext, "signal" | "toolCallId" | "shouldHandOn">): Promise<DeviceAnswer>;
  /**
   * A board page, or a region of it in board units, drawn as a picture with
   * board coordinates along its edges.
   */
  viewBoard?(input: { artifactId: string; content: unknown; pageId: string; region?: BoardRegionInput }, signal: AbortSignal): Promise<BoardPicture>;
  readCalendar(input: { from: number; to: number; title?: string }, signal: AbortSignal): Promise<string>;
  /**
   * The user's received email kept in Spectra (convex/mailStore.ts): one email
   * by id, those matching words, or what came in over the last days. Absent
   * where mail can't be read.
   */
  readMail?(input: { id?: string; words?: string; days?: number; unreadOnly?: boolean; everywhere?: boolean; places?: boolean }, signal: AbortSignal): Promise<string>;
  /** What Spectra does for the user at a set time: all of them, or one with its last results. */
  schedules?(id: string | undefined, signal: AbortSignal): Promise<ScheduleRead[]>;
  /** A work's comments, resolved ones too when asked; null when the user cannot open the work. */
  readComments(input: { artifactId: string; includeResolved?: boolean }, signal: AbortSignal): Promise<CommentRow[] | null>;
  /** A work's saved versions, newest first, and whether older ones exist; null when the user cannot open the work. */
  readVersions(input: { artifactId: string; limit: number }, signal: AbortSignal): Promise<{ versions: VersionRow[]; more: boolean } | null>;
  /** The live embeds inside a work, and whether the user can change them; null when the user cannot open the work. */
  readEmbeds(input: { artifactId: string }, signal: AbortSignal): Promise<{ embeds: EmbedRow[]; canConfigure: boolean } | null>;
  /** Who can open a work, workspace or agent; null when the user cannot share it. */
  readSharing(input: { resourceType: SharedKind; resourceId: string }, signal: AbortSignal): Promise<SharingState | null>;
  /** Invitations other people sent the user that wait for an answer. */
  readShareInvitations(signal: AbortSignal): Promise<IncomingInvitation[]>;
  /** An agent's releases and its current draft's checks; null when the user cannot open the agent. */
  readAgentReleases(input: { agentId: string }, signal: AbortSignal): Promise<AgentReleaseState | null>;
  /** An agent's bench tests and the user's recent bench answers; null when the user cannot edit the agent. */
  readAgentBench(input: { agentId: string }, signal: AbortSignal): Promise<AgentBenchState | null>;
  /** An agent's latest Foundry compilation; null when there is none or the user cannot open the agent. */
  readAgentCompilation(input: { agentId: string }, signal: AbortSignal): Promise<AgentCompilationState | null>;
  /** School records: deadlines, resources, timetable, classes, past tasks, grades, CAS, or one task or CAS experience by recordId. */
  readSchoolData(input: { purpose: string; classId?: string; recordId?: string }, signal: AbortSignal): Promise<string>;
  /** The official IB guide for a Spectra course: its outline, or sections by code, heading or words. Null when no guide is stored. */
  readSyllabusGuide(input: SyllabusGuideRequest, signal: AbortSignal): Promise<SyllabusGuideRead | null>;
  /** One of the agent's longer notes about the user; null when there is no such topic. */
  readMemoryTopic(slug: string, signal: AbortSignal): Promise<{ title: string; summary: string; content: string } | null>;
  /** Change the agent's notes about the user. Why it could not is in the result. */
  updateMemory(change: MemoryChange, signal: AbortSignal): Promise<MemoryChangeResult>;
  /**
   * A passport run brings one conversation from another AI across as a thread
   * of its own. Optional: only the server backend can create threads.
   */
  bringConversation?(input: BringConversation, signal: AbortSignal): Promise<{ threadId: string; title: string; existing: boolean }>;
  runCommand(request: CommandRequest, signal: AbortSignal): Promise<CommandResult>;
  /**
   * Record a command before the run pauses to ask, so the user's approval
   * binds to exactly this change. Optional: the in-memory backend needs none.
   */
  stageCommand?(request: CommandRequest, signal: AbortSignal): Promise<void>;
  /** Reverse the immediately preceding run in this thread using its saved undo state. */
  undoPreviousRun?(input: { approved: boolean; approvalScope?: string }, signal: AbortSignal): Promise<CommandResult>;
  /**
   * Hand the conversation to an agent (one of Spectra's own, or the user's),
   * or back to Spectra with "spectra": records it on the run and its thread,
   * and returns the agent's instructions. Null when it is unavailable. Optional.
   */
  handOff?(to: string, reason: string, signal: AbortSignal): Promise<{ id: string; title: string; instructions: string; builtin?: boolean } | null>;
  /** Only in a work's own chat, where separate jobs can be given away. */
  readonly helpers?: HelpersPort;
  /** Where there is a chat whose model can be seen and changed. */
  readonly models?: ModelsPort;
  /** Only where code projects are there to open. */
  readonly codeProjects?: CodeProjectsPort;
  /** Their apps, commits and GitHub. */
  readonly code?: CodePort;
  /** Record an edit that needs approval before asking. */
  stageArtifactUpdate?(
    input: { id: string; type: ArtifactTypeKey; title?: string; content: Record<string, unknown>; toolCallId: string; prepareFromLive?: boolean },
    signal: AbortSignal,
  ): Promise<CommandResult | void>;
}
