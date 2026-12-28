/*
 * Folders that are plainly somebody's raw material rather than work: a few
 * hundred photos, the pieces of a saved web page, an export of files named by
 * a machine. A synced folder brings its documents in and sets these aside,
 * and the person says which of them come in too (convex/asideFolders.ts).
 * Office files are never held back. Mirrored by the Bridge in
 * bridge-core/src/folder_rules.rs; folder-walk.test.ts keeps the numbers the same.
 */

/** Pictures a folder of mostly pictures may hold and still come in without asking. */
export const ASIDE_PICTURES = 12;
/** Pictures in a folder that are too many whatever is beside them. */
export const ASIDE_PICTURES_ANYWAY = 50;
/** The same for a folder named as a place for material ("images", "assets"). */
export const ASIDE_NAMED = 6;
/** Pictures with no document beside them that one synced folder brings in, over all its folders. */
export const ASIDE_LOOSE = 40;
/** Set-aside folders kept for one synced folder. */
export const ASIDE_MOST = 300;

/** Folder names that say "material", in the languages people name them in. */
export const MATERIAL_FOLDERS = new Set([
  "assets", "images", "image", "img", "imgs", "static", "icons", "thumbs", "thumbnails", "sprites", "textures", "media",
  "figures", "screenshots", "imagenes", "imágenes", "bilder", "immagini", "imagens",
]);

const PICTURES = new Set(["png", "jpg", "jpeg", "gif", "webp", "heic", "svg"]);
const PAGES = new Set(["html", "htm"]);
const PAGE_PARTS = new Set(["css", "js"]);

export type AsideKind = "pictures" | "parts" | "numbered";
/** What is held back of a folder: its pictures, its PDFs and pictures, or all of it, folders inside included. */
export type Aside = { kind: AsideKind; count: number };
/** One set-aside folder as it is kept and asked about. `path`: from the synced folder down. */
export type AsideFolder = { id: string; path: string; count: number; kind: AsideKind };

export type BulkEntry = { name: string; folder: boolean };

const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase() ?? "";
export const isPicture = (name: string) => PICTURES.has(extensionOf(name));

/** A name no person gave: a hash, a UUID or a long number, not "Lecture 12" or "2024-10-01". */
export function machineNamed(name: string) {
  const stem = name.trim().replace(/\.[a-z0-9]+$/i, "").toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(stem)) return true;
  if (/^\d{10,}$/.test(stem)) return true;
  return stem.length >= 12 && /^[0-9a-f]+$/.test(stem) && /\d/.test(stem) && /[a-f]/.test(stem);
}

/** The folder a browser puts beside a saved page ("Cells - Wikipedia_files"). */
export const isSavedPageFolder = (name: string) => /(_files|\.files|_archivos|_fichiers|-dateien)$/i.test(name.trim());

/**
 * What of a folder is set aside, or null when it all comes in. `loose` is how
 * many pictures with no document beside them this synced folder brought in so
 * far. `count` is how many files would have come in.
 */
export function asideOf(name: string, entries: readonly BulkEntry[], loose: number, comesIn: (name: string) => "work" | "resource" | "skip"): Aside | null {
  const files = entries.filter((entry) => !entry.folder);
  let pictures = 0;
  let papers = 0;
  let works = 0;
  let machine = 0;
  let pages = 0;
  let parts = 0;
  for (const file of files) {
    const as = comesIn(file.name);
    const extension = extensionOf(file.name);
    if (PAGES.has(extension)) pages += 1;
    if (PAGE_PARTS.has(extension)) parts += 1;
    if (as === "work") works += 1;
    if (as !== "resource") continue;
    if (isPicture(file.name)) pictures += 1;
    else papers += 1;
    if (machineNamed(file.name)) machine += 1;
  }
  const kept = pictures + papers;
  // The pieces of a web page: nothing in it is work, and neither is what is in its folders.
  if (isSavedPageFolder(name) || (pages > 0 && parts > 0 && works === 0)) return { kind: "parts", count: kept };
  if (machine >= ASIDE_PICTURES && machine * 5 >= kept * 4) return { kind: "numbered", count: kept };
  if (pictures >= ASIDE_PICTURES_ANYWAY || (pictures >= ASIDE_PICTURES && pictures * 5 >= files.length * 4)) return { kind: "pictures", count: pictures };
  if (MATERIAL_FOLDERS.has(name.trim().toLowerCase()) && pictures >= ASIDE_NAMED && pictures * 5 >= files.length * 3) return { kind: "pictures", count: pictures };
  if (pictures > 0 && works + papers === 0 && loose + pictures > ASIDE_LOOSE) return { kind: "pictures", count: pictures };
  return null;
}

/** Whether a file of a set-aside folder stays out: its Office files never do, unless it is a web page's pieces. */
export function heldBack(kind: AsideKind, name: string, as: "work" | "resource") {
  if (kind === "parts") return true;
  return as === "resource" && (kind === "numbered" || isPicture(name));
}

const many = (count: number, one: string) => `${count.toLocaleString("en")} ${one}${count === 1 ? "" : "s"}`;

/** "312 pictures", "48 files with machine-made names", "26 pieces of a web page". */
export function asideWords(aside: Aside) {
  if (aside.kind === "pictures") return many(aside.count, "picture");
  if (aside.kind === "numbered") return `${many(aside.count, "file")} named by a machine`;
  return `${many(aside.count, "piece")} of a web page`;
}

/** "1,140 files in 12 folders". */
export function asideTotal(folders: readonly Pick<AsideFolder, "count">[]) {
  return `${many(folders.reduce((sum, folder) => sum + folder.count, 0), "file")} in ${many(folders.length, "folder")}`;
}
