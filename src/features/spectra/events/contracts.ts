import type { TrayActionId } from "../tray/tray-model";
import type { WorkAnchor } from "../work/registry";
import type { WorkRegion } from "../anchors/locate";
import type { SpectraPreferences } from "../settings/schema";
import type { ReferenceNode } from "../references";
import type { AiSyncPurpose } from "../../../../shared/school-sync";
import type { Figure } from "../life/figure";
import type { NavigationShow } from "../collaboration/follow-navigation";
import type { Milestone } from "../../../../shared/first-run";

/** A thread list kept to one class or workspace, named for the person reading it. */
export type ThreadScope = { workspaceId: string; title: string };

export type SpectraCommandOutcome = {
  status: "completed" | "pending" | "needs-human" | "failed";
  message: string;
  data?: unknown;
  readiness?: import("../viewport-readiness").ViewportReadinessAcknowledgement;
};

export type SpectraCommands = {
  "library.organize": {
    action: "create_folder" | "rename" | "move" | "link";
    targetIds: string[];
    destinationId?: string;
    name?: string;
  };
  "library.delete": { targetIds: string[] };
  /** One of the tray's actions, on everything in it (tray-model.ts). */
  "tray.act": { action: TrayActionId };
  "work.open": {
    workId: string;
    surface?: "full" | "panel" | "tile";
    /** Land on this place inside the work (a search hit, a citation); unknown places open the work as usual. */
    region?: WorkRegion;
  };
  "document.executeCommand": {
    artifactId: string;
    commandId: string;
    params?: string | number | boolean | null;
  };
  "comments.open": { artifactId: string };
  "comments.add": { artifactId: string; body: string; regionId?: string };
  "library.import": { kind: "file" | "workspace" };
  /** Open the Add sheet in the Library on the page (a source's key, or this device). */
  "library.add": { sourceKey?: string };
  "run.stopRequested": { runId?: string };
  "follow.stopRequested": Record<string, never>;
  "navigation.show": NavigationShow;
  "navigation.home": Record<string, never>;
  /** The Library's page in front again, whatever tab of it is. */
  "library.showTab": Record<string, never>;
  "surface.share": Record<string, never>;
  /**
   * Ask a studio to close, asking first about unsynchronised changes.
   * `instance` names one copy edited in place inside another work; without it
   * the request is for the work's own studio, never those copies.
   */
  /** Closes an artifact's tab where the Library holds it open, as its own cross does. */
  "work.closeTab": { workId: string };
  "work.requestClose": { workId: string; instance?: string };
  "work.reveal": { workId: string; path?: string };
  /** A school task's card, beside whatever page is open (docs/workspace/04, "Tasks are items"). */
  "task.open": { recordId: string };
  "quiz.preview": { workId: string };
  "deck.study": { workId: string };
  "work.revealAnchor": { anchor: WorkAnchor; focus?: boolean };
  "run.openConversation": { runId: string; threadId?: string };
  "reference.insert": {
    hostWorkId: string;
    target?: WorkAnchor;
    reference?: ReferenceNode;
    /** What the given reference shows, for the name and the room it takes. */
    source?: { workId: string; type: string; title: string };
    /** Where in the page: where the caret is when not said. A point is in viewport pixels. */
    place?: "end" | { x: number; y: number };
    /** Lay it on this embed's card as another tab instead of a new card. */
    stackOnto?: string;
  };
  "reference.remove": { hostWorkId: string; embedId: string };
  /** Shows this artifact in another: what of it, then where (embed-elsewhere). */
  "reference.showElsewhere": { artifactId: string };
  /** Finds work to add as a reference, in a picker at the caret (`at`, in viewport pixels). */
  "reference.add": {
    hostWorkId: string;
    at?: { x: number; y: number };
    stackOnto?: string;
    /** Already chosen (a pasted link, one dropped here): on to what of it to show. */
    artifactId?: string;
    /** It goes where it was dropped, not where the caret is. */
    place?: { x: number; y: number };
    /** Closed without choosing: puts back what was typed or pasted. */
    onDismiss?: (typed: string | null) => void;
  };
  "settings.manageAccount": Record<string, never>;
  "settings.clearLocalComputeCache": Record<string, never>;
  "settings.change": { patch: Record<string, unknown>; section?: string };
  "sync.policy.change": { targetIds: string[]; patch: Record<string, unknown> };
  "memory.write": {
    action: "create" | "revise";
    content: string;
    memoryId?: string;
  };
  "sharing.change": {
    resourceType: "workspace" | "artifact" | "agent" | "folder" | "work";
    resourceId: string;
    action: "invite" | "change_level" | "revoke";
    subjectId?: string;
    invitationId?: string;
    grantId?: string;
    level?: "read" | "modify";
  };
  "managebac.sync": {
    purpose: AiSyncPurpose;
  };
  "managebac.selectClasses": {
    recordIds: string[];
    expectedRevision?: number;
    retention?: "keep_in_spectra" | "archive_projection";
  };
  "managebac.importResource": {
    sourceRecordId: string;
    refresh?: boolean;
    requestKey?: string;
  };
};

export type SpectraEvents = {
  "artifact.lensActivated": { artifactId: string; projection?: unknown };
  /** A work moved between this computer and the cloud: an open copy reads it again so it joins the fresh live history. */
  "artifact.storageMoved": { artifactId: string };
  "workspace.refreshRequested": Record<string, never>;
  "threads.changed": Record<string, never>;
  /** A work was started, renamed, finished or taken away: the lists of works read again. */
  "works.changed": Record<string, never>;
  /** Undo was pressed on a chat Spectra put in a work: it goes back where it was, under its own name. */
  "work.chatMoved": { threadId: string; from: string | null; title: string };
  /** A thread got its generated name, which every place showing it can use at once. */
  "thread.named": { threadId: string; title: string };
  /** Something may have put work on the calendar or moved it (a finished run); an open calendar reads again. */
  "calendar.changed": Record<string, never>;
  /** Something about this computer's Bridge changed: refresh what shows it. */
  "devices.changed": Record<string, never>;
  /** A Code work's published build changed (Spectra published or took it down). */
  "code.publishedChanged": { artifactId: string };
  /** An agent's releases or checks changed (Spectra ran its checks, or released, promoted, rolled back or suspended one). */
  "agent.releasesChanged": { agentId: string };
  /** An agent's bench changed (Spectra asked it a question, or kept or removed a test). */
  "agent.benchChanged": { agentId: string };
  /** Spectra compiled an agent in the Foundry: its drafted skills wait on the compiler job. */
  "agent.compiled": { agentId: string };
  /** Open an agent in the Agents page's own studio (rather than in Side beside it). */
  "agent.open": { agentId: string };
  "notifications.changed": Record<string, never>;
  /** Open the account's notifications (the profile page's Notifications row). */
  "notifications.open": Record<string, never>;
  /* Open the pending share invitations in the Library (a notification's
     Review), including when the Library already shows them. */
  "invitations.review": Record<string, never>;
  "workspaces.changed": Record<string, never>;
  "shell.sidebarLayout": { collapsed: boolean };
  /* The workbench row asking chrome to rail the sidebar because open panels
     do not fit beside the expanded sidebar (presentational; never writes the
     stored preference). */
  "shell.sidebarCrowd": { crowded: boolean };
  "shell.focusSidebarSearch": Record<string, never>;
  /** `only: "works"` opens it on artifacts alone (Recent's search in the sidebar). */
  "shell.openCommandBar": { only?: "works" };
  /* Find a thread: the chat page's search, else the island's thread switcher (SHELL.md). */
  "threads.open": { query?: string; scope?: ThreadScope };
  /** Open the help panel for the page on screen (the ? beside its title, the ? key, Help in the account menu). */
  "help.open": Record<string, never>;
  /** Show me opens a section of Computers (the page is already showing). */
  "devices.section": { section: "overview" | "activity" | "files" | "office" | "settings" };
  /** The person reached a first-time milestone (08, "Activation, counted"); it is counted once. */
  "firstRun.reached": { milestone: Milestone };
  /** Open the island's composer; `fresh` lets go of the thread in focus first. */
  /** Open the composer; `text` and `references` start it written, for the student to edit and send. */
  /** `send` sends the text at once, as if the student had pressed send (the daily brief's "Make it"). */
  /** Who an open thread is with now (an agent's id, or "spectra"): the island's edge takes its colour. */
  /** agentId: who answered last. kept: the agent the person chose, which the next message goes to (null: Auto). */
  "thread.agent": { threadId: string; agentId: string; kept?: string | null };
  /** A passport began to be read, or Spectra filed something typed into the notes: Profile reads them again. */
  "memory.changed": Record<string, never>;
  "island.compose": { fresh?: boolean; text?: string; references?: Array<{ id: string; type: string; title: string }>; send?: boolean; thread?: { threadId: string; title: string }; /** Start with this agent picked (Use in chat). */ agentId?: string };
  /** A thread opened from elsewhere arrives in the island: `from` is what it leaves (ISLAND.md, "Arriving threads"). */
  "island.arrive": { threadId: string; from?: Figure };
  /** Open the feedback form, as the rail's feedback button does. */
  "feedback.open": Record<string, never>;
  /** A notification reaches the user through the island (SHELL.md). */
  "island.notify": { id: string; title: string; detail?: string; tone: "done" | "problem" | "needs" | "info" };
  /** The user opened a notification from the island; the account's notifications act on it. */
  "notifications.choose": { id: string };
  "work.unavailable": { workId: string };
  /** Works dragged from the Library onto the one open beside it: they open side by side, snapped to that side. */
  "work.tileBeside": { besideId: string; side: "left" | "right" | "top" | "bottom"; works: Array<{ id: string; title: string; type?: string }> };
  "work.updated": { workId: string; origin: "human" | "ai" | "system" };
  "run.changed": { runId: string };
  /** Open a run's details: what it did, step by step (a failed run's "Open logs"). */
  "run.openDetails": { runId: string; title: string };
  "ai.ui.referenceReceipt": {
    runId?: string;
    hostWorkId: string;
    targetWorkId: string;
    phase:
      | "queued_refresh"
      | "consent"
      | "viewport_ready"
      | "canonical_write"
      | "verified_native_write"
      | "failed"
      | "host_unmounted";
    message: string;
    ok: boolean;
  };
  "run.requiredInput": {
    runId: string;
    requestId: string;
    kind: "choice" | "short_answer" | "file" | "permission" | "context";
  };
  "integration.statusChanged": {
    integration: string;
    state: string;
  };
  "settings.changed": { preferences: SpectraPreferences };
  /** Changed on the account by something else than this page (Spectra): read them again. */
  "settings.changedElsewhere": Record<string, never>;
  "navigation.readiness": import("../viewport-readiness").ViewportReadinessAcknowledgement;
  "navigation.manualInteraction": {
    surface: string;
    interaction: "pointer" | "keyboard" | "wheel";
    targetId?: string;
  };
};

export type SpectraQueries = {
  "work.active": { workId: string | null };
  "run.active": { runIds: string[] };
  /* The island prism's status dot, so still copies (the favicon, the tray) say the same. */
  "prism.status": { status: import("../life/prism").PrismStatus | null };
  /* The thread open in the route's Side: the island replies to it. */
  "side.thread": { threadId: string; title: string } | null;
  /* Whether a closable panel (work or a conversation) holds the Side: a page's
     collapsible panel tucks into its edge tab until it closes (SHELL.md). */
  "side.open": { kind: "work" | "thread" } | null;
};
