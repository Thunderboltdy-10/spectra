/*
 * What a folder brought in from a cloud drive holds for Spectra, shared by
 * OneDrive and Google Drive (and mirrored by the Bridge in
 * bridge-core/src/folder_rules.rs). A folder comes in whole, sub-folders
 * included: Office files and Google's own files become works that sync, PDFs
 * and images come in as they are, and everything else is left where it is.
 * A folder that is plainly a code project, or a tool's own folder, is skipped
 * whole, and a walk stops at a size a person would not pick on purpose.
 */

/** Files one walk brings in at most; the rest is named in the note. */
export const WALK_MAX_FILES = 2_000;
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
export function leftOutNote(left: WalkLeftOut | undefined) {
  if (!left) return undefined;
  const parts: string[] = [];
  if (left.projects.length === 1) parts.push(`Skipped "${left.projects[0]}": it looks like a code project.`);
  else if (left.projects.length > 1) parts.push(`Skipped ${many(left.projects.length, "code project")} (${left.projects.slice(0, 3).join(", ")}${left.projects.length > 3 ? "…" : ""}).`);
  if (left.overLimit) parts.push(`Stopped at ${WALK_MAX_FILES.toLocaleString("en")} files; ${many(left.overLimit, "more file")} stayed where they are.`);
  if (left.tooDeep) parts.push(`${many(left.tooDeep, "folder")} nested more than ${WALK_MAX_DEPTH} deep stayed out.`);
  if (left.other) parts.push(`${many(left.other, "file")} of other kinds stayed out.`);
  return parts.length ? parts.join(" ") : undefined;
}

/** Folders one walk visits at most; past this it stops as at the file limit. */
export const WALK_MAX_FOLDERS = 1_000;
/** A PDF or picture larger than this stays where it is. */
export const WALK_MAX_RESOURCE_BYTES = 50 * 1024 * 1024;

/** One folder still to visit: `done` files of it handled, its sub-folders queued once `listed`. */
export type WalkFolder = { id: string; depth: number; done?: number; listed?: boolean };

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
  startedAt: number;
};

export type WalkChild = { id: string; name: string; folder: boolean; size?: number; mimeType?: string };

export type WalkPort = {
  /** What a folder holds, all of it. */
  list(folderId: string): Promise<WalkChild[]>;
  isWork(child: WalkChild): boolean;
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
        .map((item) => ({ id: item.id.slice(0, 200), depth: Number(item.depth) || 0, ...(item.done ? { done: Number(item.done) } : {}), ...(item.listed ? { listed: true } : {}) })),
      made: Object.fromEntries(Object.entries(state.made ?? {}).filter(([, node]) => typeof node === "string").slice(0, WALK_MAX_FOLDERS + 1)),
      pending: Object.fromEntries(Object.entries(state.pending ?? {}).filter(([, item]) => item && typeof item.name === "string" && typeof item.parentId === "string").slice(0, WALK_MAX_FOLDERS)),
      taken: Number(state.taken) || 0,
      folders: Number(state.folders) || 0,
      left: mergeLeftOut(emptyLeftOut(), state.left),
      startedAt: Number(state.startedAt) || Date.now(),
    };
  } catch {
    return null;
  }
}

const byName = (a: WalkChild, b: WalkChild) => a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id);

/**
 * One round of a walk: folders first-in first-out, each one's files in name
 * order, until the round's budget is spent. Files already in Spectra (`known`)
 * are passed over; one that fails is skipped and tried again by the next
 * walk. Returns how many came in; the state says what's left.
 */
export async function walkRound(
  state: WalkState,
  port: WalkPort,
  known: ReadonlySet<string>,
  budget: { ms: number; files: number; now?: () => number },
) {
  const now = budget.now ?? Date.now;
  const started = now();
  let added = 0;
  let failed = 0;
  const spent = () => added + failed >= budget.files || now() - started >= budget.ms;

  const nodeFor = async (id: string): Promise<string> => {
    if (state.made[id] !== undefined) return state.made[id]!;
    const seen = state.pending[id];
    if (!seen) return "";
    const parentNodeId = await nodeFor(seen.parentId);
    const nodeId = parentNodeId ? (await port.makeFolder({ id, name: seen.name, parentId: seen.parentId }, parentNodeId)) ?? "" : "";
    state.made[id] = nodeId;
    delete state.pending[id];
    if (nodeId && nodeId !== parentNodeId) state.folders += 1;
    return nodeId;
  };

  while (state.queue.length && !spent()) {
    const folder = state.queue[0]!;
    const children = (await port.list(folder.id)).slice().sort(byName);
    if (!folder.listed) {
      if (looksLikeCodeProject(children)) {
        state.left.projects = [...new Set([...state.left.projects, state.pending[folder.id]?.name ?? (folder.id === state.rootId ? state.rootName ?? "this folder" : folder.id)])].slice(0, 20);
        delete state.pending[folder.id];
        state.queue.shift();
        continue;
      }
      for (const sub of children.filter((child) => child.folder)) {
        if (skipsFolderByName(sub.name)) continue;
        if (folder.depth + 1 > WALK_MAX_DEPTH) {
          state.left.tooDeep += 1;
          continue;
        }
        if (state.queue.length + Object.keys(state.made).length >= WALK_MAX_FOLDERS) {
          state.left.overLimit += 1;
          continue;
        }
        state.pending[sub.id] = { name: sub.name.slice(0, 200), parentId: folder.id };
        state.queue.push({ id: sub.id, depth: folder.depth + 1 });
      }
      folder.listed = true;
    }
    const files = children.filter((child) => !child.folder);
    let index = folder.done ?? 0;
    for (; index < files.length; index += 1) {
      if (spent()) break;
      const file = files[index]!;
      const as = treatFile(file.name, () => port.isWork(file), file.mimeType);
      if (as === "skip" || (as === "resource" && (file.size ?? 0) > WALK_MAX_RESOURCE_BYTES)) {
        state.left.other += 1;
        continue;
      }
      if (known.has(file.id)) continue;
      if (state.taken >= WALK_MAX_FILES) {
        state.left.overLimit += files.slice(index).filter((rest) => treatFile(rest.name, () => port.isWork(rest), rest.mimeType) !== "skip" && !known.has(rest.id)).length;
        state.queue = [];
        return { added, failed, more: false };
      }
      const parentNodeId = await nodeFor(folder.id);
      if (!parentNodeId) continue;
      try {
        await port.bring(file, as, parentNodeId);
        added += 1;
        state.taken += 1;
      } catch (error) {
        if (walkFatal(error)) {
          folder.done = index;
          throw error;
        }
        failed += 1;
      }
    }
    if (index < files.length) {
      folder.done = index;
      break;
    }
    state.queue.shift();
  }
  return { added, failed, more: state.queue.length > 0 };
}
