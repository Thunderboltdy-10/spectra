"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { USUAL_MODE } from "../../../../../shared/agent-session";
import { projectNameFrom } from "../../../../../shared/code-project-name";
import { plainEmphasis } from "../../ai/inline-emphasis";
import { useAgentRuntime } from "../../ai/use-agent-runtime";
import { useBridgeAvailability } from "../../bridge/availability";
import { loadBridgeStatusCache } from "../../bridge/client";
import { WorkHomeCancelled } from "../../bridge/device-works";
import { newArtifactPayload } from "../../components/blueprint-choices";
import { useAuthedArgs } from "../../data/use-authed-args";
import { useSideQuery } from "../../data/use-kept-query";
import { useTreeActions } from "../../organization/tree-client";
import { useComputers } from "./afar/computers";
import type { LinePhase } from "./afar/line";
import { useBackups } from "./backup";
import { keepLooks, keptLooks } from "./home/look";
import { useSmallLooks } from "./home/small-looks";
import { knownProjects, useLibraryItem, useProjectsInLibrary, useSmallProjects } from "./in-library";
import { askCode, askWork, type CodeAbout, type CodeApp, type CodeLook } from "./protocol";
import { codeStore, EMPTY_VIEW } from "./store";
import { sentence } from "./words";

export { sentence };

/*
 * Everything the Code page knows of the projects, from its three places: the
 * account (their chats), the computers (their folders and what runs), and the
 * Library (small ones nobody opened here yet). This computer is asked directly,
 * the person's others through the hub (`afar/`).
 */

export type ProjectRow = NonNullable<FunctionReturnType<typeof api.codeProjects.get>>;

/** What was last said in a project, as a card says it: the words, without the marks they were written with. */
export function lastWords(said: string | null | undefined) {
  const words = plainEmphasis((said ?? "").replace(/`+/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/(^|[.:!?]\s)(?:#{1,6}|>|[-*])\s+/g, "$1")).trim();
  return words || null;
}

export type AComputer = { id: string; name: string };

/** So many other computers are looked at. Who has more has them where their projects are looked at first. */
const OTHERS = 4;

export type CodeCard = {
  artifactId: string;
  title: string;
  /** Null for one that was never opened here: its chat is made the first time. */
  threadId: string | null;
  /** What this computer calls its folder, when it is here. */
  projectId: string | null;
  /** Its files are in a folder on a computer, rather than in Spectra. */
  placed: boolean;
  /** The computer its folder is on, when it can't be reached from this page. */
  away: string | null;
  /** Why it can't: how the line to that computer stands, or that it isn't connected to the account any more. */
  why?: LinePhase | "gone" | null;
  /** That computer, for trying it again. */
  awayId?: string | null;
  /** The other computer it is worked with on. Null when its folder is on this one. */
  computer?: AComputer | null;
  /** That computer is this one: Spectra for desktop isn't answering this browser. */
  near: boolean;
  about: CodeAbout | null;
  app: CodeApp | null;
  repository: ProjectRow["repository"] | null;
  start: string | null;
  mode: NonNullable<ProjectRow["mode"]>;
  copyId: string | null;
  /** The last thing said in its chat. */
  last: string | null;
  working: boolean;
  helpers: number;
  changedAt: number;
  /** Null for one that was never opened here. */
  begunAt: number | null;
  look: CodeLook | null;
};

export function useCode() {
  const availability = useBridgeAvailability();
  // Knocks only where the desktop app is known to be: the page waits for it, it doesn't look for it.
  const here = availability === "ready";
  useEffect(() => (here ? codeStore.follow() : undefined), [here]);
  const view = useSyncExternalStore(codeStore.subscribe, codeStore.now, () => EMPTY_VIEW);
  const rows = useSideQuery(api.codeProjects.list, useAuthedArgs({}));
  const { small, look } = useSmallProjects();
  const ready = here && view.phase === "ready";
  // While it is still being asked, nothing is said to be away.
  const settled = availability !== "checking" && !(here && view.phase === "starting");
  const self = settled && !ready ? (loadBridgeStatusCache()?.deviceId ?? null) : null;
  const projects = ready ? view.projects : EMPTY_VIEW.projects;
  const devices = useSideQuery(api.bridge.devices, useAuthedArgs({}));
  const mine = ready ? (loadBridgeStatusCache()?.deviceId ?? null) : null;
  // The computers with a project of theirs, and without this one the last that was there: a new project goes to it.
  const others = useMemo(() => {
    if (!devices || !settled) return [];
    const holds = new Set((rows ?? []).flatMap((row) => (row.place?.computerId ? [String(row.place.computerId)] : [])));
    const all = devices.map((device) => ({ id: String(device._id), name: device.name, seen: device.lastSeenAt ?? 0 })).filter((device) => device.id !== mine).sort((a, b) => b.seen - a.seen);
    return all.filter((device, index) => holds.has(device.id) || (!ready && index === 0)).slice(0, OTHERS);
  }, [devices, mine, ready, rows, settled]);
  const elsewhere = useComputers(others);
  /** Where a project begins when this device has no folders of its own. */
  const target = useMemo(() => (ready ? null : (others.find((one) => elsewhere.get(one.id)?.phase === "ready") ?? null)), [elsewhere, others, ready]);
  // A project here that the account has on a computer that is gone isn't known either: it gets this one.
  const known = useMemo(() => (rows ? knownProjects(rows, devices) : null), [devices, rows]);
  useProjectsInLibrary(projects, known);
  useBackups(projects);
  const placed = useMemo(() => new Set((rows ?? []).filter((row) => row.place).map((row) => String(row.artifactId))), [rows]);
  const looks = useSmallLooks(useMemo(() => (rows && small ? small.filter((one) => !placed.has(one.id)).sort((a, b) => b.updatedAt - a.updatedAt) : null), [placed, rows, small]), ready);
  const seen = view.kinds;
  useEffect(() => {
    const looks = Object.entries(seen).flatMap(([id, about]) => (about.look ? [[id, about.look] as const] : []));
    if (looks.length) keepLooks(Object.fromEntries(looks));
  }, [seen]);
  const cards = useMemo(() => {
    const before = ready ? {} : keptLooks();
    const folders = new Map(projects.map((project) => [project.id, project]));
    const listed = (rows ?? []).map((row): CodeCard => {
      const local = row.place ? folders.get(row.place.projectId) : undefined;
      const at = !local && row.place?.computerId ? others.find((one) => one.id === row.place!.computerId) : undefined;
      const there = at ? elsewhere.get(at.id) : undefined;
      // A line that broke a moment ago is being tried again: what was there still is.
      const afar = there && (there.phase === "ready" || there.phase === "joining") ? there.code.projects.find((project) => project.id === row.place!.projectId) : undefined;
      const folder = local ?? afar;
      const known = afar ? there!.code : view;
      const joining = there && (there.phase === "joining" || (there.phase === "ready" && there.code.phase === "starting"));
      return {
        artifactId: String(row.artifactId),
        title: row.title,
        threadId: row.threadId ? String(row.threadId) : null,
        projectId: folder?.id ?? null,
        placed: Boolean(row.place),
        away: row.place && !folder && settled ? at?.name || row.place.computer || "another computer" : null,
        why: !row.place || folder || !settled ? null : there ? (joining ? "joining" : there.phase === "ready" ? null : there.phase) : devices && row.place.computerId && !devices.some((device) => String(device._id) === row.place!.computerId) ? "gone" : null,
        awayId: there && at && !folder ? at.id : null,
        computer: afar && at ? { id: at.id, name: at.name } : null,
        near: Boolean(!ready && row.place?.computerId && row.place.computerId === self),
        about: folder ? (known.kinds[folder.id] ?? null) : null,
        app: folder ? (known.apps[folder.id] ?? null) : null,
        repository: row.repository ?? null,
        start: row.start ?? null,
        mode: row.mode ?? USUAL_MODE,
        copyId: row.copyId ?? null,
        last: lastWords(row.last),
        working: row.working,
        helpers: row.helpers,
        changedAt: row.workedAt,
        begunAt: row.begunAt ?? null,
        look: (folder ? known.kinds[folder.id]?.look : row.place ? before[row.place.projectId] : looks[String(row.artifactId)]) ?? null,
      };
    });
    const linked = new Set([...listed.map((card) => card.artifactId), ...projects.map((project) => project.library)]);
    const unlinked = rows && small ? small.filter((one) => !linked.has(one.id)) : [];
    return [
      ...listed,
      ...unlinked.map((one): CodeCard => ({ artifactId: one.id, title: one.title, threadId: null, projectId: null, placed: false, away: null, near: false, about: null, app: null, repository: null, start: null, mode: "edits", copyId: null, last: null, working: false, helpers: 0, changedAt: one.updatedAt, begunAt: null, look: looks[one.id] ?? null })),
    ].sort((a, b) => b.changedAt - a.changedAt);
  }, [devices, elsewhere, looks, others, projects, ready, rows, self, settled, small, view]);
  const nearest = others[0] ? { ...others[0], phase: elsewhere.get(others[0].id)?.phase ?? ("joining" as const) } : null;
  return { availability, here: ready, /** Another computer this page works with, when it has none itself. */ target, /** The one that was there last, and how the line to it stands. */ nearest, phase: here ? view.phase : ("away" as const), projects, cards, read: rows !== undefined && small !== null, look };
}
export type CodeWorld = ReturnType<typeof useCode>;

export type Opened = { artifactId: string; threadId: string; title: string };

/** The ways a project begins. Each ends with its chat, or with null when the person changed their mind. */
export function useNewProject(here: boolean, target: AComputer | null, nearest: (AComputer & { phase: LinePhase }) | null) {
  const item = useLibraryItem();
  const openChat = useMutation(api.codeProjects.open);
  const { createWorkHere } = useTreeActions();
  const { status } = useAgentRuntime();
  const [busy, setBusy] = useState<null | "new" | "folder">(null);
  // Files in a folder are Codex's and Claude's to work on. Without either, a project runs in the browser.
  const agent = status?.claude?.state === "ready" || status?.codex?.state === "ready";
  const chatOf = useCallback(async (artifactId: string): Promise<Opened> => {
    const { threadId, title } = await openChat({ artifactId: artifactId as Id<"spectraArtifacts"> });
    return { artifactId, threadId: String(threadId), title };
  }, [openChat]);
  const attempt = useCallback(async (what: "new" | "folder", act: () => Promise<Opened | null>) => {
    setBusy(what);
    try {
      return await act();
    } catch (error) {
      if (!(error instanceof WorkHomeCancelled)) toast.error(what === "folder" ? "That folder couldn’t be added" : "The project wasn’t made", { description: sentence(error) });
      return null;
    } finally {
      setBusy(null);
    }
  }, []);
  /** `words`: what the person said, when that is how it began. */
  const empty = useCallback((words?: string) => attempt("new", async () => {
    const name = projectNameFrom(words ?? "");
    // The page only just opened: the computer it goes to is still being reached.
    const to = target ?? (!here && nearest?.phase === "joining" ? await askCode("state", {}, { computer: nearest.id }).then(() => nearest, () => null) : null);
    if ((here || to) && (agent || (to && !target))) {
      const { project } = await askWork("new-project", { name }, { computer: to?.id ?? null });
      const artifactId = await item(project.id, to);
      return await chatOf(artifactId);
    }
    const { summary, content } = await newArtifactPayload("code");
    const { artifactId } = await createWorkHere({ blueprintKey: "code", title: name, summary, content, parentId: null });
    return await chatOf(String(artifactId));
  }), [agent, attempt, chatOf, createWorkHere, here, item, nearest, target]);
  const folder = useCallback(() => attempt("folder", async () => {
    const { project } = await askCode("add-project", {}, { computer: null });
    return project ? await chatOf(await item(project.id)) : null;
  }), [attempt, chatOf, item]);
  return { busy, chatOf, empty, folder, item };
}
export type NewProject = ReturnType<typeof useNewProject>;
