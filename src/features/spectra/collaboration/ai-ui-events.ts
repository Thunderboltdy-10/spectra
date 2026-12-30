import { rememberCommittedPerformance } from "./committed-performances";
import { getFollowedAiActorId, isFollowingAi, noteAiLocation, noteAiSurface } from "./follow-ai";
import { playLanded, type Landed } from "../hand/play";
import { isFollowRoute } from "./follow-navigation";
import { workRegionFrom } from "../anchors/locate";
import { spectraBus } from "../events";
import { holdPreferences } from "../settings/preference-store";
import { handleSettingsObservationEvent } from "./settings-observation-client";
import { DEVICES_HREF } from "../bridge/client";
import { runAiDeviceAction } from "../devices/device-actions";
import { devicePairing } from "../devices/pairing";
import { postSpectra } from "../data/api";
import { toast } from "@/components/ui/toast";
import { askForTiles } from "../panes/library-sets";
import { continueWork } from "../work-units/open-work";
import { addToTray, clearTray, removeFromTray, type TrayItem } from "../tray/tray-store";

export type SpectraAiUiEvent = {
  key: string;
  runId?: string;
  payload?: Record<string, unknown>;
};

/** Remember only canonical artifact effects. operation_preview names a pending
 * shell that public artifact reads cannot open yet; following that id causes
 * a 403 loop while the real saved result is still being prepared. */
export function rememberCommittedArtifactResult(event: {
  runId: string;
  affected: Array<{ type: string; id: string }>;
}): void {
  const artifactId = [...event.affected]
    .reverse()
    .find((item) => item.type === "artifact" && item.id.trim())?.id;
  if (!artifactId) return;
  noteAiLocation({ actorId: event.runId, artifactId });
}

const SHOWN_LINKS_KEY = "spectra.ai.shownPublicLinks";

/** True the first time this computer acts on a run event: run events replay
 * after a reload and reach every tab watching the run. */
function claimPublicLinkNotice(operationId: string): boolean {
  try {
    const shown = JSON.parse(window.localStorage.getItem(SHOWN_LINKS_KEY) ?? "[]") as unknown;
    const list = Array.isArray(shown) ? shown.filter((id): id is string => typeof id === "string") : [];
    if (list.includes(operationId)) return false;
    window.localStorage.setItem(SHOWN_LINKS_KEY, JSON.stringify([...list, operationId].slice(-50)));
    return true;
  } catch {
    return true;
  }
}

/** A public link Spectra made: its address reaches the user alone, fetched
 * from the server with their own session, never through the run's events. */
async function showAiPublicLink(runId: string, operationId: string) {
  if (!claimPublicLinkNotice(operationId)) return;
  let url: string;
  try {
    url = new URL((await postSpectra<{ url: string }>({ action: "revealAiPublicLink", runId, operationId })).url, window.location.origin).toString();
  } catch {
    return; // Turned off or expired since; Share shows what is on.
  }
  toast.success("Spectra made a public link", {
    id: `ai-public-link:${operationId}`,
    description: "Anyone with the link can view this artifact. Turn it off any time in Share.",
    duration: Infinity,
    closeButton: true,
    action: {
      label: "Copy link",
      onClick: async () => {
        try {
          await navigator.clipboard.writeText(url);
          toast.success("Link copied.");
        } catch {
          toast.error("Could not copy the link. Open Share to make a new one.");
        }
      },
    },
  });
}

/**
 * Where Spectra's work landed on a page: someone watching is taken there, and
 * its cursor goes to it if the person can see it (hand/play.ts). A replayed
 * event (after a reload, in another tab) is shown once on this computer.
 */
function noteSurface(event: SpectraAiUiEvent, update: Parameters<typeof noteAiSurface>[0], landed: Pick<Landed, "made" | "name" | "effect"> = {}) {
  if (!event.runId) {
    landed.effect?.();
    return noteAiSurface(update);
  }
  // A setting was pressed as the step began; its page is not an object to point at.
  const target = update.route === "settings" ? undefined : update.target;
  const fresh = !target || claimPublicLinkNotice(`perform:${event.runId}:${event.key}:${update.route}:${target}:${update.note ?? ""}`);
  playLanded(event.runId, { page: update.route, stays: update.at === undefined, go: () => noteAiSurface(update, true), ...(fresh && target ? { target } : {}), ...landed });
}

/** Spectra gathering things for the person: into the same tray, or side by side at once. */
function changeTray(action: string | undefined, items: TrayItem[]) {
  if (action === "add") addToTray(items);
  if (action === "remove") removeFromTray(items.map((item) => item.key));
  if (action === "clear") clearTray();
  if (action !== "open") return;
  if (!items.length) {
    spectraBus.command("tray.act", { action: "tile" });
    return;
  }
  const works = items.flatMap((item) => (item.kind === "artifact" ? [{ id: item.id, title: item.title, ...(item.type ? { type: item.type } : {}) }] : []));
  if (!works.length) return;
  askForTiles(works);
  if (!/^\/(library|workspace)(\/|$)/.test(window.location.pathname)) spectraBus.command("navigation.show", { route: "library", intent: "explicit" });
}

function rememberEvent(event: SpectraAiUiEvent): void {
  if (event.key === "public_link_created") {
    const operationId = event.payload?.operationId;
    if (event.runId && typeof operationId === "string" && operationId) void showAiPublicLink(event.runId, operationId);
    return;
  }
  if (event.key === "organize_library") {
    const targetId = event.payload?.targetId;
    noteSurface(event, {
      ...(event.runId ? { actorId: event.runId } : {}),
      route: "library",
      ...(typeof targetId === "string" && targetId ? { target: targetId } : {}),
      note:
        typeof event.payload?.note === "string"
          ? event.payload.note
          : "Updating the Library",
    }, event.payload?.action === "create_folder" ? { made: "folder" } : {});
    return;
  }
  if (event.key === "tray_changed") {
    const { action, items, changeId } = (event.payload ?? {}) as { action?: string; items?: TrayItem[]; changeId?: string };
    // A replayed event changes nothing again: the person may have cleared the tray since.
    if (!changeId || !claimPublicLinkNotice(`tray:${changeId}`)) return;
    changeTray(action, Array.isArray(items) ? items : []);
    return;
  }
  if (event.key === "work_opened" || event.key === "work_changed") {
    const { workUnitId, title, changeId, action, threadId, from, threadTitle } = (event.payload ?? {}) as { workUnitId?: string; title?: string; changeId?: string; action?: string; threadId?: string; from?: string | null; threadTitle?: string };
    if (!workUnitId) return;
    spectraBus.emit("works.changed", {});
    // The conversation went to the work it is about: said once, and undone in one press.
    if (action === "take_chat") {
      if (!threadId || !changeId || !claimPublicLinkNotice(`work:${changeId}`)) return;
      spectraBus.emit("threads.changed", {});
      toast.message(`This chat is now in ${title || "that work"}.`, { action: { label: "Undo", onClick: () => spectraBus.emit("work.chatMoved", { threadId, from: from ?? null, title: threadTitle ?? "" }) } });
      return;
    }
    // Opened where they are; one it started for them is offered, never put in front of what they are reading.
    if (event.key === "work_opened") {
      if (changeId && claimPublicLinkNotice(`work:${changeId}`)) continueWork(workUnitId);
    } else if (action === "start" && claimPublicLinkNotice(`work-started:${workUnitId}`))
      toast.success(title ? `Started ${title}.` : "Started a work.", { action: { label: "Open", onClick: () => continueWork(workUnitId, "overview") } });
    return;
  }
  if (event.key === "proposal_answered") {
    const { note } = (event.payload ?? {}) as { note?: string };
    noteSurface(event, { ...(event.runId ? { actorId: event.runId } : {}), route: "library", note: note ?? "Updating the Library" });
    return;
  }
  if (event.key === "settings_changed") {
    const targetId = event.payload?.targetId;
    noteSurface(event, {
      ...(event.runId ? { actorId: event.runId } : {}),
      route: "settings",
      target: typeof targetId === "string" && targetId ? targetId : "preferences",
      note:
        typeof event.payload?.note === "string"
          ? event.payload.note
          : "Updating Spectra settings",
      // Someone watching sees the choice pressed, and then what it does.
    }, { effect: holdPreferences() });
    return;
  }
  if (event.key === "sync_policy_changed") {
    const targetId = event.payload?.targetId;
    noteSurface(event, {
      ...(event.runId ? { actorId: event.runId } : {}),
      route: "library",
      ...(typeof targetId === "string" && targetId ? { target: targetId } : {}),
      note:
        typeof event.payload?.note === "string"
          ? event.payload.note
          : "Updating sync policy",
    });
    return;
  }
  if (event.key === "share_invitation_answered") {
    spectraBus.emit("notifications.changed", {});
    noteSurface(event, {
      ...(event.runId ? { actorId: event.runId } : {}),
      route: "library",
      note: typeof event.payload?.note === "string" ? event.payload.note : "Answered an invitation",
    });
    return;
  }
  // Sharing and memory change nothing the user is looking at: a watched view stays where the work is.
  if (event.key === "sharing_changed" || event.key === "memory_written") return;
  if (event.key === "managebac_sync_requested") {
    noteSurface(event, {
      ...(event.runId ? { actorId: event.runId } : {}),
      route: "school",
      note:
        typeof event.payload?.note === "string"
          ? event.payload.note
          : "Requested a ManageBac refresh",
    });
    return;
  }
  if (event.key === "devices_action") {
    const payload = event.payload ?? {};
    const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
    const action = text(payload.action);
    if (!action) return;
    const actorId = event.runId;
    const note = text(payload.note) ?? "Working on your devices";
    void runAiDeviceAction(
      { action, actionId: text(payload.actionId), grantId: text(payload.grantId), deviceId: text(payload.deviceId), path: text(payload.path) },
      (connect) => {
        if (!connect) {
          noteSurface(event, { ...(actorId ? { actorId } : {}), route: "devices", note });
          return;
        }
        // The user approved connecting this computer: show Devices, which
        // starts pairing, whether or not they watch Spectra.
        devicePairing().want();
        if (window.location.pathname.startsWith(DEVICES_HREF)) return;
        // The app shell's navigator moves there with the client router.
        spectraBus.command("navigation.show", { route: "devices", intent: "explicit", target: "connect" });
      },
    );
    return;
  }
  if (event.key === "devices_changed") {
    spectraBus.emit("devices.changed", {});
    noteSurface(event, {
      ...(event.runId ? { actorId: event.runId } : {}),
      route: "devices",
      note: typeof event.payload?.note === "string" ? event.payload.note : "Updated your devices",
    });
    return;
  }
  if (event.key === "managebac_resource_imported") {
    // The copy is a work in the Library: watching Spectra opens it.
    const artifactId = event.payload?.targetId;
    if (typeof artifactId !== "string" || !artifactId) return;
    noteAiLocation({
      ...(event.runId ? { actorId: event.runId } : {}),
      artifactId,
      note: typeof event.payload?.note === "string" ? event.payload.note : "Copied a school resource into your Library",
    });
    return;
  }
  if (event.key === "managebac_classes_selected") {
    noteSurface(event, {
      ...(event.runId ? { actorId: event.runId } : {}),
      route: "settings",
      target: "managebac",
      note:
        typeof event.payload?.note === "string"
          ? event.payload.note
          : "Updated ManageBac class selection",
    });
    return;
  }
  if (event.key === "managebac_sync_preferences" || event.key === "managebac_class_workspaces") {
    // What syncs is set on the School page; class workspaces live in the library.
    noteSurface(event, {
      ...(event.runId ? { actorId: event.runId } : {}),
      route: event.key === "managebac_sync_preferences" ? "school" : "library",
      note:
        typeof event.payload?.note === "string"
          ? event.payload.note
          : "Updating your school sync",
    });
    return;
  }
  if (event.key === "version_saved" || event.key === "version_restored") {
    const artifactId = event.payload?.targetId;
    if (typeof artifactId !== "string" || !artifactId) return;
    noteAiLocation({
      ...(event.runId ? { actorId: event.runId } : {}),
      artifactId,
      note: typeof event.payload?.note === "string" ? event.payload.note : "Saved a version",
    });
    return;
  }
  if (event.key === "calendar_changed") {
    const { targetId, at, made, name } = event.payload ?? {};
    noteSurface(event, {
      ...(event.runId ? { actorId: event.runId } : {}),
      route: made === "task" ? "tasks" : "calendar",
      ...(typeof at === "number" && made !== "task" ? { at } : {}),
      ...(typeof targetId === "string" && targetId ? { target: targetId } : {}),
      note:
        typeof event.payload?.note === "string"
          ? event.payload.note
          : "Updating Calendar",
    }, made === "event" || made === "task" ? { made, ...(typeof name === "string" ? { name } : {}) } : {});
    // Read each committed placement while its arrival target is still fresh.
    // Waiting for the run's final event can leave a mounted Calendar stale
    // throughout a multi-step plan and miss the block's light entirely.
    spectraBus.emit("calendar.changed", {});
    return;
  }
  if (event.key === "mail_changed") {
    const targetId = event.payload?.targetId;
    noteSurface(event, {
      ...(event.runId ? { actorId: event.runId } : {}),
      route: "mail",
      ...(typeof targetId === "string" && targetId ? { target: targetId } : {}),
      note: typeof event.payload?.note === "string" ? event.payload.note : "Writing an email",
    });
    return;
  }
  if (event.key === "reference_insert") {
    const hostWorkId = event.payload?.hostWorkId;
    const targetWorkId = event.payload?.targetWorkId;
    if (typeof hostWorkId !== "string" || typeof targetWorkId !== "string") return;
    const receipt = event.payload?.receipt;
    const saved = receipt && typeof receipt === "object"
      ? receipt as Record<string, unknown> : undefined;
    const canonical = saved?.phase === "canonical_write" && typeof saved.versionId === "string" &&
      typeof saved.operationId === "string" && typeof saved.embedId === "string";
    const message = canonical ? "Embedded" : "Waiting for the embed to be saved";
    // UI events may replay after reload. The journal already performed the
    // insertion; never invoke the mounted editor's mutation a second time.
    spectraBus.emit("ai.ui.referenceReceipt", {
      ...(event.runId ? { runId: event.runId } : {}), hostWorkId, targetWorkId,
      phase: canonical ? "canonical_write" : "queued_refresh", message, ok: Boolean(canonical),
    });
    noteAiLocation({ ...(event.runId ? { actorId: event.runId } : {}), artifactId: hostWorkId, note: message });
    return;
  }
  if (event.key === "runtime_published") {
    const artifactId = event.payload?.targetId;
    if (typeof artifactId !== "string" || !artifactId) return;
    spectraBus.emit("code.publishedChanged", { artifactId });
    noteAiLocation({
      ...(event.runId ? { actorId: event.runId } : {}),
      artifactId,
      note: typeof event.payload?.note === "string" ? event.payload.note : "Published the live build",
    });
    return;
  }
  if (event.key === "agent_released" || event.key === "agent_checked") {
    const agentId = event.payload?.targetId;
    if (typeof agentId !== "string" || !agentId) return;
    spectraBus.emit("agent.releasesChanged", { agentId });
    noteAiLocation({
      ...(event.runId ? { actorId: event.runId } : {}),
      artifactId: agentId,
      note: typeof event.payload?.note === "string" ? event.payload.note : "Released the agent",
    });
    return;
  }
  if (event.key === "agent_compiled") {
    const agentId = event.payload?.targetId;
    if (typeof agentId !== "string" || !agentId) return;
    spectraBus.emit("agent.compiled", { agentId });
    noteAiLocation({
      ...(event.runId ? { actorId: event.runId } : {}),
      artifactId: agentId,
      note: typeof event.payload?.note === "string" ? event.payload.note : "Compiled the agent in the Foundry",
    });
    return;
  }
  if (event.key === "agent_bench_changed") {
    const agentId = event.payload?.targetId;
    if (typeof agentId !== "string" || !agentId) return;
    spectraBus.emit("agent.benchChanged", { agentId });
    noteAiLocation({
      ...(event.runId ? { actorId: event.runId } : {}),
      artifactId: agentId,
      note: typeof event.payload?.note === "string" ? event.payload.note : "Changed the agent's bench",
    });
    return;
  }
  if (event.key === "comment_changed" || event.key === "embed_changed") {
    const artifactId = event.payload?.targetId;
    if (typeof artifactId !== "string" || !artifactId) return;
    noteAiLocation({
      ...(event.runId ? { actorId: event.runId } : {}),
      artifactId,
      note: typeof event.payload?.note === "string" ? event.payload.note : "Changed a comment",
    });
    return;
  }
  if (event.key === "comment_added") {
    const artifactId = event.payload?.targetId;
    if (typeof artifactId !== "string" || !artifactId) return;
    const regionId = event.payload?.regionId;
    noteAiLocation({
      ...(event.runId ? { actorId: event.runId } : {}),
      artifactId,
      ...(typeof regionId === "string" && regionId
        ? { path: `/comments/${regionId}` }
        : {}),
      note:
        typeof event.payload?.note === "string"
          ? event.payload.note
          : "Added an AI comment",
    });
    return;
  }
  if (event.key !== "navigate" && event.key !== "navigate_spectra") return;
  const destination = event.payload?.destination;
  const targetId = event.payload?.targetId;
  showRequestedPlace(event, destination, targetId);
  if (destination === "artifact" && typeof targetId === "string" && targetId) {
    const region = workRegionFrom(event.payload?.region);
    noteAiLocation({
      ...(event.runId ? { actorId: event.runId } : {}),
      artifactId: targetId,
      ...(region ? { region } : {}),
      note: "Opening the requested artifact",
    });
    return;
  }
  if (!isFollowRoute(destination) || destination === "artifact") return;
  noteSurface(event, {
    ...(event.runId ? { actorId: event.runId } : {}),
    route: destination,
    ...(typeof targetId === "string" && targetId ? { target: targetId } : {}),
    ...(typeof event.payload?.highlight === "string" && event.payload.highlight ? { highlight: event.payload.highlight } : {}),
    note: `Opening ${destination}`,
  });
}

/** The AI was asked to show something: it opens now, once, on this computer. Replays of older runs do nothing. */
function showRequestedPlace(event: SpectraAiUiEvent, destination: unknown, targetId: unknown): void {
  const requestedAt = event.payload?.requestedAt;
  if (typeof requestedAt !== "number" || Date.now() - requestedAt > 120_000) return;
  if (!isFollowRoute(destination)) return;
  const target = typeof targetId === "string" && targetId ? targetId : undefined;
  const highlight = typeof event.payload?.highlight === "string" && event.payload.highlight ? event.payload.highlight : undefined;
  if (!claimPublicLinkNotice(`show:${event.runId ?? ""}:${destination}:${target ?? ""}${highlight ? `:${highlight}` : ""}`)) return;
  // Someone watching is already being taken there.
  if (event.runId && isFollowingAi() && getFollowedAiActorId() === event.runId) return;
  if (destination === "artifact") {
    if (!target) return;
    const region = workRegionFrom(event.payload?.region);
    void spectraBus.command("work.open", { workId: target, surface: "panel", ...(region ? { region } : {}) });
    return;
  }
  void spectraBus.command("navigation.show", { route: destination, intent: "explicit", ...(target ? { target } : {}), ...(highlight ? { highlight } : {}) });
}

/** Remember durable outcomes without replaying actions that already happened.
 * Only a watched run moves the person's view. */
export function handleSpectraAiUiEvent(event: SpectraAiUiEvent): void {
  if (handleSettingsObservationEvent(event)) return;
  if (event.key === "artifact_performance") {
    const performance = rememberCommittedPerformance(event.payload?.performance, event.payload?.committedAt);
    if (performance) noteAiLocation({ actorId: event.runId ?? performance.runId, artifactId: performance.artifactId });
    return;
  }
  rememberEvent(event);
}
