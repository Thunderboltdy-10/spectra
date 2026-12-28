"use client";

import { useCallback, useRef, useState, type DragEvent } from "react";
import { toast } from "@/components/ui/toast";
import { bringEach } from "./import-kinds";

/*
 * Files dragged in from the computer onto the Library (Library, "Drag and
 * drop"): onto the list they land in the folder on screen, onto a folder or a
 * place (in the list or the rail) they land in it. A folder comes with what is
 * in it, as a folder of the same name. The target lights up while
 * the files are held over it. Anywhere else the window's guard says where
 * files go.
 */

const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

/** The folder or place under the pointer, or the folder on screen; null where files can't land. */
function dropTarget(event: DragEvent, here: string | null | undefined): string | null | undefined {
  const element = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-drop-node]");
  if (!element) return undefined;
  const kind = element.dataset.dropKind;
  const nodeId = element.dataset.dropNode;
  if (kind === "container" && nodeId) return nodeId === "root" ? null : nodeId;
  // A row that isn't a folder, or the list itself: the folder on screen.
  if ((kind === "item" || kind === "surface") && here !== undefined) return here;
  return undefined;
}

export function useFileDrop({
  here,
  nameOf,
  upload,
  makeFolder,
  onOpen,
}: {
  /** The folder on screen (null at the top), or undefined where the list isn't a folder. */
  here: string | null | undefined;
  nameOf: (nodeId: string | null) => string;
  upload?: (file: File, parentNodeId: string | null) => Promise<string | null>;
  /** Makes a folder and gives its id, for a folder let go here. */
  makeFolder: (name: string, parentNodeId: string | null) => Promise<string>;
  onOpen: (nodeId: string | null) => void;
}) {
  /** The target lit up: a node id, "root" for the top, null when nothing is held. */
  const [over, setOver] = useState<string | null>(null);
  const depth = useRef(0);

  const onDragEnter = useCallback((event: DragEvent) => {
    if (!upload || !carriesFiles(event)) return;
    depth.current += 1;
  }, [upload]);

  const onDragOver = useCallback((event: DragEvent) => {
    if (!upload || !carriesFiles(event)) return;
    const target = dropTarget(event, here);
    if (target === undefined) {
      setOver(null);
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setOver(target ?? "root");
  }, [here, upload]);

  const onDragLeave = useCallback((event: DragEvent) => {
    if (!upload || !carriesFiles(event)) return;
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setOver(null);
  }, [upload]);

  const onDrop = useCallback((event: DragEvent) => {
    depth.current = 0;
    setOver(null);
    if (!upload || !carriesFiles(event)) return;
    const target = dropTarget(event, here);
    if (target === undefined) return;
    event.preventDefault();
    // Read before anything is awaited: what was let go can only be asked for now.
    const held = droppedFiles(event.dataTransfer);
    const place = nameOf(target);
    void (async () => {
      const { kept, left } = deviceFiles(await held);
      if (!kept.length) return;
      if (left) toast.warning(leftOutWords(left));
      const files = kept.map(({ file }) => file);
      const id = toast.info(files.length === 1 ? `Adding ${files[0]!.name} to ${place}…` : `Adding ${files.length} files to ${place}…`, { duration: Infinity });
      const folders = await foldersFor(kept.map(({ folder }) => folder), target, makeFolder);
      const added = (await bringEach(kept, ({ file, folder }) => {
        const parent = folders.get(folder);
        return parent === undefined ? Promise.resolve(null) : upload(file, parent).catch(() => null);
      })).filter(Boolean).length;
      if (!added) {
        toast.error(files.length === 1 ? `${files[0]!.name} couldn't be added. Check the file type and try again.` : "Those files couldn't be added. Check their types and try again.", { id, duration: 6000 });
        return;
      }
      const message = added === files.length
        ? `${added === 1 ? files[0]!.name : `${added} files`} added to ${place}.`
        : `${added} of ${files.length} files added to ${place}. The others couldn't be read.`;
      toast.success(message, target === here ? { id, duration: 4000 } : { id, action: { label: "Open", onClick: () => onOpen(target) } });
    })();
  }, [here, makeFolder, nameOf, onOpen, upload]);

  return { over, handlers: { onDragEnter, onDragOver, onDragLeave, onDrop } };
}

/** A file let go here, and the folder it was in ("Practicals/Week 1"), empty when it was let go by itself. */
export type Dropped = { name: string; file: File; folder: string };

/** Every file that was let go, those inside a folder too. */
export async function droppedFiles(transfer: Pick<DataTransfer, "items" | "files">): Promise<Dropped[]> {
  const entries = Array.from(transfer.items ?? []).flatMap((item) => (item.kind === "file" ? [item.webkitGetAsEntry?.() ?? null] : []));
  const loose = Array.from(transfer.files, (file): Dropped => ({ name: file.name, file, folder: "" }));
  if (!entries.some((entry) => entry?.isDirectory)) return loose;
  const found: Dropped[] = [];
  const read = async (entry: FileSystemEntry | null, folder: string): Promise<void> => {
    // One past the limit is enough to say that some were left.
    if (!entry || entry.name.startsWith(".") || found.length > DEVICE_ADD_LIMIT) return;
    if (entry.isFile) {
      const file = await new Promise<File | null>((resolve) => (entry as FileSystemFileEntry).file(resolve, () => resolve(null)));
      if (file) found.push({ name: file.name, file, folder });
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const path = folder ? `${folder}/${entry.name}` : entry.name;
    // A folder is read in parts, until a part comes back empty.
    for (;;) {
      const part = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
      if (!part.length) return;
      for (const each of part) await read(each, path);
    }
  };
  for (const entry of entries) await read(entry, "");
  return found;
}

/** The folder each path goes in, made one level at a time. One that couldn't be made has no place. */
export async function foldersFor(paths: readonly string[], root: string | null, make: (name: string, parent: string | null) => Promise<string>) {
  const made = new Map<string, string | null>([["", root]]);
  for (const path of new Set(paths)) {
    const names = path ? path.split("/") : [];
    for (let depth = 1; depth <= names.length; depth += 1) {
      const here = names.slice(0, depth).join("/");
      const parent = made.get(names.slice(0, depth - 1).join("/"));
      if (made.has(here) || parent === undefined) continue;
      const id = await make(names[depth - 1]!, parent).catch(() => null);
      if (id) made.set(here, id);
    }
  }
  return made;
}

/** Files one add takes from a device; a larger choice is added in parts, and the rest is said. */
export const DEVICE_ADD_LIMIT = 1_000;

/** The files to add (hidden ones left out) and how many past the limit were not taken. */
export function deviceFiles<T extends { name: string }>(files: readonly T[]) {
  const shown = files.filter((file) => !file.name.startsWith("."));
  return { kept: shown.slice(0, DEVICE_ADD_LIMIT), left: Math.max(0, shown.length - DEVICE_ADD_LIMIT) };
}

export function leftOutWords(left: number) {
  return `${DEVICE_ADD_LIMIT.toLocaleString()} files are added at a time: ${left.toLocaleString()} more weren't. Add them next.`;
}
