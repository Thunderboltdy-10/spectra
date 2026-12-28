/*
 * What a folder brought in from a cloud drive holds for Spectra, shared by
 * OneDrive and Google Drive (and mirrored by the Bridge in
 * bridge-core/src/folder_rules.rs). A folder comes in whole, sub-folders
 * included: Office files and Google's own files become works that sync, PDFs
 * and images come in as they are, and everything else is left where it is.
 * A folder that is plainly a code project, or a tool's own folder, is skipped
 * whole, and a walk stops at a size a person would not pick on purpose.
 */

import { ASIDE_MOST, asideOf, asideTotal, heldBack, isPicture, type AsideFolder } from "./bulk-folders";

/** Files one walk brings in at most, far past a person's own folder; the rest is named in the note. */
export const WALK_MAX_FILES = 10_000;
/** Folders deep a walk goes, the picked folder being 0. */
export const WALK_MAX_DEPTH = 12;

/** Folders that belong to a tool, never to a person's work. */
export const TOOL_FOLDERS = new Set([
  "node_modules", ".git", ".svn", ".hg", ".venv", "venv", "env", "dist", "build", "out", "target",
  "__pycache__", ".next", ".nuxt", ".cache", ".gradle", ".idea", ".vscode", "bin", "obj", "vendor", "coverage",
]);

/** A file in a folder that says the folder is a code project. */
export const PROJECT_MARKERS = new Set([
  "package.json", "cargo.toml", "pyproject.toml", "setup.py", "go.mod", "pom.xml", "build.gradle", "gemfile",
  "composer.json", "makefile", "cmakelists.txt", ".gitignore", "tsconfig.json", "requirements.txt",
]);

export const CODE_EXTENSIONS = new Set([
  "js", "jsx", "ts", "tsx", "mjs", "cjs", "py", "rs", "go", "java", "kt", "c", "h", "cpp", "hpp", "cs", "rb", "php",
  "swift", "scala", "sh", "ps1", "lua", "dart", "vue", "svelte", "css", "scss", "lock", "toml", "yml", "yaml", "xml", "ini",
]);

export const RESOURCE_EXTENSIONS = new Set(["pdf", "png", "jpg", "jpeg", "gif", "webp", "heic", "svg"]);

export type WalkEntry = { name: string; folder: boolean };

export function extensionOf(name: string) {
  const match = /\.([a-z0-9]+)$/i.exec(name.trim());
  return match ? match[1]!.toLowerCase() : "";
}

/** A folder skipped by its name alone: hidden, or a tool's own. */
export function skipsFolderByName(name: string) {
  const plain = name.trim().toLowerCase();
  return plain.startsWith(".") || TOOL_FOLDERS.has(plain);
}

/**
 * Whether a folder's own entries say it is a code project: one of the files a
 * project starts with, or mostly source files among many.
 */
export function looksLikeCodeProject(entries: readonly WalkEntry[]) {
  const files = entries.filter((entry) => !entry.folder);
  if (files.some((file) => PROJECT_MARKERS.has(file.name.trim().toLowerCase()))) return true;
  if (entries.some((entry) => entry.folder && entry.name.trim().toLowerCase() === ".git")) return true;
  if (files.length < 6) return false;
  const code = files.filter((file) => CODE_EXTENSIONS.has(extensionOf(file.name))).length;
  return code * 2 > files.length;
}

/** How a file comes in: as a work that syncs, as itself, or not at all. */
export type FileTreatment = "work" | "resource" | "skip";

export function treatFile(name: string, isWork: (name: string) => boolean, mimeType?: string): FileTreatment {
  if (name.trim().startsWith("~$") || name.trim().startsWith(".")) return "skip";
  if (isWork(name)) return "work";
  if (RESOURCE_EXTENSIONS.has(extensionOf(name))) return "resource";
  // Drive keeps files without an extension; its type says what they are.
  return mimeType === "application/pdf" || /^image\/(png|jpeg|gif|webp|heic|svg\+xml)$/.test(mimeType ?? "") ? "resource" : "skip";
}

/** An error that ends the round, not just the file: the account or the provider said stop. */
export function walkFatal(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /^(RATE_LIMITED|CONNECTION_REVOKED|CONNECTION_NOT_FOUND|AUTH_|SOURCE_MOUNT_NOT_FOUND|CONNECTOR_UNCONFIGURED)/.test(message);
}

/** What a walk left out, said once at the end. */
export type WalkLeftOut = { projects: string[]; other: number; overLimit: number; tooDeep: number };

export const emptyLeftOut = (): WalkLeftOut => ({ projects: [], other: 0, overLimit: 0, tooDeep: 0 });

export function mergeLeftOut(a: WalkLeftOut, b: Partial<WalkLeftOut> | undefined): WalkLeftOut {
  return {
    projects: [...new Set([...a.projects, ...(b?.projects ?? [])])].slice(0, 20),
    other: a.other + (b?.other ?? 0),
    overLimit: a.overLimit + (b?.overLimit ?? 0),
    tooDeep: a.tooDeep + (b?.tooDeep ?? 0),
  };
}

const many = (count: number, one: string, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;

/** The note under "12 files syncing in History", or nothing when nothing was left out. */
export function leftOutNote(left: WalkLeftOut | undefined, aside: readonly AsideFolder[] = []) {
  if (!left) return undefined;
  const parts: string[] = [];
  if (aside.length) parts.push(`Left out ${asideTotal(aside)} that look like source material.`);
  if (left.projects.length === 1) parts.push(`Skipped "${left.projects[0]}": it looks like a code project.`);
  else if (left.projects.length > 1) parts.push(`Skipped ${many(left.projects.length, "code project")} (${left.projects.slice(0, 3).join(", ")}${left.projects.length > 3 ? "…" : ""}).`);
  if (left.overLimit) parts.push(`Stopped at ${WALK_MAX_FILES.toLocaleString("en")} files; ${many(left.overLimit, "more file")} stayed where they are.`);
  if (left.tooDeep) parts.push(`${many(left.tooDeep, "folder")} nested more than ${WALK_MAX_DEPTH} deep stayed out.`);
  if (left.other) parts.push(`${many(left.other, "file")} of other kinds stayed out.`);
  return parts.length ? parts.join(" ") : undefined;
}

/** Folders one walk visits at most; past this it stops as at the file limit. */
export const WALK_MAX_FOLDERS = 2_500;
/** A PDF or picture larger than this stays where it is. */
export const WALK_MAX_RESOURCE_BYTES = 50 * 1024 * 1024;

/**
 * One folder still to visit: `done` files of it handled, its sub-folders queued
 * once `listed`. `also`: files past `done` that came in before the round
 * stopped, since several come in at once.
 */
export type WalkFolder = {
  id: string; depth: number; done?: number; listed?: boolean; also?: string[];
  /** From the synced folder down to this one, for saying where it is. */
  path?: string;
  /** The person chose it, or a folder around it: nothing in it is set aside. */
  free?: boolean;
};

/**
 * Where a walk has got to, kept between rounds (on the synced folder's row, or
 * by the page for a copy). `made` is each source folder's Library folder ("" for
 * one the person deleted in Spectra); `pending` the folders seen but not made
 * yet: a folder is only made once something comes into it, so a folder holding
 * nothing Spectra takes leaves no empty shell.
 */
export type WalkState = {
  rootId: string;
  rootName?: string;
  queue: WalkFolder[];
  made: Record<string, string>;
  pending: Record<string, { name: string; parentId: string }>;
  taken: number;
  folders: number;
  left: WalkLeftOut;
  /** Folders of source material set aside so far (bulk-folders.ts), and the pictures without a document beside them that came in. */
  aside?: AsideFolder[];
  loose?: number;
  /** Only some folders are gone through (sourceWalkState.ts `news`). */
  partial?: boolean;
  startedAt: number;
};

export type WalkChild = { id: string; name: string; folder: boolean; size?: number; mimeType?: string };

export type WalkPort = {
  /** What a folder holds, all of it. */
  list(folderId: string): Promise<WalkChild[]>;
  isWork(child: WalkChild): boolean;
  /** A PDF or picture Spectra already has whose bytes changed at the source since: it is brought again. */
  changed?(child: WalkChild): boolean;
  /** The Library folder for a source folder under `parentNodeId`, or null when the person deleted it. */
  makeFolder(child: { id: string; name: string; parentId: string }, parentNodeId: string): Promise<string | null>;
  bring(child: WalkChild, as: "work" | "resource", parentNodeId: string): Promise<void>;
};

export function startWalk(rootId: string, rootNodeId: string, rootName?: string, at = Date.now()): WalkState {
  return { rootId, ...(rootName ? { rootName: rootName.slice(0, 200) } : {}), queue: [{ id: rootId, depth: 0 }], made: { [rootId]: rootNodeId }, pending: {}, taken: 0, folders: 0, left: emptyLeftOut(), startedAt: at };
}

/** A walk state read back from storage or a request, or null when it isn't one. */
export function walkStateOf(value: unknown): WalkState | null {
  try {
    const state = (typeof value === "string" ? JSON.parse(value) : value) as WalkState;
    if (!state || typeof state.rootId !== "string" || !Array.isArray(state.queue) || typeof state.made !== "object") return null;
    return {
      rootId: state.rootId,
      ...(typeof state.rootName === "string" ? { rootName: state.rootName.slice(0, 200) } : {}),
      queue: state.queue.filter((item) => item && typeof item.id === "string").slice(0, WALK_MAX_FOLDERS)
        .map((item) => ({ id: item.id.slice(0, 200), depth: Number(item.depth) || 0, ...(item.done ? { done: Number(item.done) } : {}), ...(item.listed ? { listed: true } : {}),
          ...(typeof item.path === "string" ? { path: item.path.slice(0, 300) } : {}), ...(item.free ? { free: true } : {}),
          ...(Array.isArray(item.also) ? { also: item.also.filter((id) => typeof id === "string").slice(0, WALK_LANES * 4) } : {}) })),
      made: Object.fromEntries(Object.entries(state.made ?? {}).filter(([, node]) => typeof node === "string").slice(0, WALK_MAX_FOLDERS + 1)),
      pending: Object.fromEntries(Object.entries(state.pending ?? {}).filter(([, item]) => item && typeof item.name === "string" && typeof item.parentId === "string").slice(0, WALK_MAX_FOLDERS)),
      taken: Number(state.taken) || 0,
      folders: Number(state.folders) || 0,
      left: mergeLeftOut(emptyLeftOut(), state.left),
      ...(Array.isArray(state.aside) ? {
        aside: state.aside.filter((item) => item && typeof item.id === "string" && ["pictures", "parts", "numbered"].includes(item.kind)).slice(0, ASIDE_MOST)
          .map((item) => ({ id: item.id.slice(0, 200), path: String(item.path ?? "").slice(0, 300), count: Number(item.count) || 0, kind: item.kind })),
      } : {}),
      ...(state.partial ? { partial: true } : {}),
      ...(state.loose ? { loose: Number(state.loose) || 0 } : {}),
      startedAt: Number(state.startedAt) || Date.now(),
    };
  } catch {
    return null;
  }
}

const byName = (a: WalkChild, b: WalkChild) => a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id);

/** Files a round brings in at once: most of a file's time is waiting for the drive and for Convex. */
export const WALK_LANES = 6;
/** Folders listed ahead of the one being worked through. */
const LIST_AHEAD = 4;

export type WalkBudget = {
  ms: number;
  files: number;
  now?: () => number;
  /** Files at once; one by default, which keeps to name order. */
  lanes?: number;
  /** Called every `saveEvery` ms while files come in, with where the walk is; false ends the round. */
  onProgress?: (at: WalkState) => Promise<boolean>;
  saveEvery?: number;
  /** Set-aside folders the person asked for: they come in, with every folder inside them. */
  bringIn?: ReadonlySet<string>;
};

/** A folder being worked through: where its scan is, what is still coming in, what was passed over. */
type OpenFolder = { folder: WalkFolder; files: WalkChild[]; index: number; pending: Set<number>; broken: Set<number>; skipped: number[] };

/**
 * Whether a folder is source material, judged by what it holds. One whose
 * files are mostly in Spectra already was let in before, so it goes on.
 */
function setAside(name: string, children: readonly WalkChild[], loose: number, comesIn: (child: WalkChild) => FileTreatment, known: ReadonlySet<string>) {
  const kinds = new Map(children.map((child) => [child.name, child.folder ? "skip" as const : comesIn(child)]));
  const aside = asideOf(name, children, loose, (file) => kinds.get(file) ?? "skip");
  if (!aside) return null;
  const candidates = children.filter((child) => !child.folder && kinds.get(child.name) === "resource");
  const inAlready = candidates.filter((child) => known.has(child.id)).length;
  return inAlready > 0 && inAlready * 2 >= candidates.length ? null : aside;
}

/**
 * One round of a walk: folders first-in first-out, each one's files in name
 * order, several at once, until the round's budget is spent. Files already in
 * Spectra (`known`) are passed over; one that fails is skipped and tried again
 * by the next walk. Returns how many came in; the state says what's left.
 */
export async function walkRound(state: WalkState, port: WalkPort, known: ReadonlySet<string>, budget: WalkBudget) {
  const now = budget.now ?? Date.now;
  const lanes = Math.max(1, budget.lanes ?? 1);
  const saveEvery = budget.saveEvery ?? 10_000;
  const started = now();
  let savedAt = started;
  let added = 0;
  let failed = 0;
  let fatal: unknown;
  let halted = false;
  const coming = new Set<Promise<void>>();
  const open = new Map<string, OpenFolder>();
  const spent = () => halted || fatal !== undefined || added + failed + coming.size >= budget.files || now() - started >= budget.ms;

  // Two files of one new folder ask for it once.
  const making = new Map<string, Promise<string>>();
  const nodeFor = (id: string): Promise<string> => {
    if (state.made[id] !== undefined) return Promise.resolve(state.made[id]!);
    const under = making.get(id);
    if (under) return under;
    const seen = state.pending[id];
    if (!seen) return Promise.resolve("");
    const made = (async () => {
      const parentNodeId = await nodeFor(seen.parentId);
      const nodeId = parentNodeId ? (await port.makeFolder({ id, name: seen.name, parentId: seen.parentId }, parentNodeId)) ?? "" : "";
      state.made[id] = nodeId;
      delete state.pending[id];
      if (nodeId && nodeId !== parentNodeId) state.folders += 1;
      return nodeId;
    })().finally(() => making.delete(id));
    making.set(id, made);
    return made;
  };

  const listings = new Map<string, Promise<WalkChild[]>>();
  const listed = (id: string) => {
    let listing = listings.get(id);
    if (!listing) {
      listing = port.list(id).then((children) => children.slice().sort(byName));
      // Listed ahead: a failure is thrown where the folder is worked through.
      listing.catch(() => undefined);
      listings.set(id, listing);
    }
    return listing;
  };

  /** Where the walk is, as it can be stored: every folder with files still coming in stays queued, from the first of them. */
  const standing = (): WalkState => {
    const queue: WalkFolder[] = [];
    let recounted = 0;
    for (const folder of state.queue) {
      const at = open.get(folder.id);
      if (!at) {
        queue.push(folder);
        continue;
      }
      const left = [...at.pending, ...at.broken];
      if (at.index >= at.files.length && !left.length) continue;
      const done = Math.min(at.index, ...left);
      // Files of other kinds past `done` are counted when the next round passes them.
      recounted += at.skipped.filter((index) => index >= done).length;
      const waiting = new Set(left);
      const also = at.files.slice(done, at.index).filter((_, offset) => !waiting.has(done + offset) && !at.skipped.includes(done + offset)).map((file) => file.id);
      queue.push({ id: folder.id, depth: folder.depth, done, listed: true, ...(folder.path ? { path: folder.path } : {}), ...(folder.free ? { free: true } : {}), ...(also.length ? { also: also.slice(0, WALK_LANES * 4) } : {}) });
    }
    return {
      ...state, queue, made: { ...state.made }, pending: { ...state.pending },
      left: { ...state.left, projects: [...state.left.projects], other: Math.max(0, state.left.other - recounted) },
    };
  };

  const bring = (at: OpenFolder, index: number, file: WalkChild, as: "work" | "resource") => {
    at.pending.add(index);
    const run = (async () => {
      try {
        const parentNodeId = await nodeFor(at.folder.id);
        if (parentNodeId) {
          await port.bring(file, as, parentNodeId);
          added += 1;
          state.taken += 1;
        }
      } catch (error) {
        if (walkFatal(error)) {
          fatal ??= error;
          at.broken.add(index);
        } else failed += 1;
      }
      at.pending.delete(index);
    })().finally(() => coming.delete(run));
    coming.add(run);
  };

  /** Lets the walk's owner store where it is, now and then. */
  const checkIn = async () => {
    if (!budget.onProgress || now() - savedAt < saveEvery) return;
    savedAt = now();
    if (!(await budget.onProgress(standing()))) halted = true;
  };

  let full = false;
  try {
    for (let position = 0; position < state.queue.length && !spent() && !full; position += 1) {
      const folder = state.queue[position]!;
      if (lanes > 1) for (const next of state.queue.slice(position + 1, position + 1 + LIST_AHEAD)) void listed(next.id);
      const children = await listed(folder.id).catch((error: unknown) => {
        // A folder inside that was deleted or closed off meanwhile is passed over; the picked one ends the round.
        if (folder.id !== state.rootId && /^REMOTE_(GONE|FORBIDDEN)/.test(error instanceof Error ? error.message : "")) return null;
        throw error;
      });
      listings.delete(folder.id);
      if (!children) {
        delete state.pending[folder.id];
        open.set(folder.id, { folder, files: [], index: 0, pending: new Set(), broken: new Set(), skipped: [] });
        continue;
      }
      const isWork = (child: WalkChild) => treatFile(child.name, () => port.isWork(child), child.mimeType);
      if (budget.bringIn?.has(folder.id)) folder.free = true;
      if (!folder.listed) {
        if (looksLikeCodeProject(children)) {
          state.left.projects = [...new Set([...state.left.projects, state.pending[folder.id]?.name ?? (folder.id === state.rootId ? state.rootName ?? "this folder" : folder.id)])].slice(0, 20);
          delete state.pending[folder.id];
          open.set(folder.id, { folder, files: [], index: 0, pending: new Set(), broken: new Set(), skipped: [] });
          continue;
        }
        const name = state.pending[folder.id]?.name ?? folder.path?.split("/").pop() ?? (folder.id === state.rootId ? state.rootName ?? "" : "");
        const aside = folder.free ? null : setAside(name, children, state.loose ?? 0, isWork, known);
        if (aside?.count) state.aside = [...(state.aside ?? []).filter((item) => item.id !== folder.id), { id: folder.id, path: folder.path ?? state.pending[folder.id]?.name ?? "", ...aside }].slice(0, ASIDE_MOST);
        if (aside?.kind === "parts") {
          delete state.pending[folder.id];
          open.set(folder.id, { folder, files: [], index: 0, pending: new Set(), broken: new Set(), skipped: [] });
          continue;
        }
        if (!aside && !folder.free && !children.some((child) => !child.folder && isWork(child) !== "skip" && !isPicture(child.name)))
          state.loose = (state.loose ?? 0) + children.filter((child) => !child.folder && isPicture(child.name)).length;
        for (const sub of children.filter((child) => child.folder)) {
          if (skipsFolderByName(sub.name)) continue;
          if (folder.depth + 1 > WALK_MAX_DEPTH) {
            state.left.tooDeep += 1;
            continue;
          }
          if (state.queue.length - position + Object.keys(state.made).length >= WALK_MAX_FOLDERS) {
            state.left.overLimit += 1;
            continue;
          }
          if (state.queue.some((queued) => queued.id === sub.id)) continue;
          if (state.made[sub.id] === undefined) state.pending[sub.id] = { name: sub.name.slice(0, 200), parentId: folder.id };
          state.queue.push({ id: sub.id, depth: folder.depth + 1, path: `${folder.path ? `${folder.path}/` : ""}${sub.name}`.slice(0, 300), ...(folder.free ? { free: true } : {}) });
        }
        folder.listed = true;
      }
      const files = children.filter((child) => !child.folder);
      const at: OpenFolder = { folder, files, index: folder.done ?? 0, pending: new Set(), broken: new Set(), skipped: [] };
      open.set(folder.id, at);
      const also = new Set(folder.also ?? []);
      const held = folder.free ? undefined : state.aside?.find((item) => item.id === folder.id);
      for (; at.index < files.length; at.index += 1) {
        if (spent()) break;
        const file = files[at.index]!;
        const as = isWork(file);
        if (as === "skip" || (as === "resource" && (file.size ?? 0) > WALK_MAX_RESOURCE_BYTES)) {
          state.left.other += 1;
          at.skipped.push(at.index);
          continue;
        }
        // Of a folder set aside: said once, in the question about it. What Spectra already has keeps syncing.
        if (held && !known.has(file.id) && heldBack(held.kind, file.name, as)) continue;
        if (also.has(file.id) || (known.has(file.id) && !(as === "resource" && port.changed?.(file)))) continue;
        // The last places wait for what is still coming in, so the limit is exact.
        while (state.taken < WALK_MAX_FILES && state.taken + coming.size >= WALK_MAX_FILES && coming.size) await Promise.race(coming);
        if (state.taken >= WALK_MAX_FILES) {
          state.left.overLimit += files.slice(at.index).filter((rest) => treatFile(rest.name, () => port.isWork(rest), rest.mimeType) !== "skip" && !known.has(rest.id)).length;
          full = true;
          break;
        }
        bring(at, at.index, file, as);
        while (coming.size >= lanes) await Promise.race(coming);
        await checkIn();
      }
    }
  } catch (error) {
    fatal ??= error;
  }
  await Promise.all(coming);

  const end = standing();
  Object.assign(state, end);
  if (full) state.queue = [];
  if (fatal !== undefined) throw fatal;
  return { added, failed, more: state.queue.length > 0 };
}
