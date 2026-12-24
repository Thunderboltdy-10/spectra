"use client";

import { useCallback, useRef, useState, type DragEvent } from "react";
import { toast } from "@/components/ui/toast";
import { bringEach } from "./import-kinds";

/*
 * Files dragged in from the computer onto the Library (Library, "Drag and
 * drop"): onto the list they land in the folder on screen, onto a folder or a
 * place (in the list or the rail) they land in it. The target lights up while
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
  onOpen,
}: {
  /** The folder on screen (null at the top), or undefined where the list isn't a folder. */
  here: string | null | undefined;
  nameOf: (nodeId: string | null) => string;
  upload?: (file: File, parentNodeId: string | null) => Promise<string | null>;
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
    const { kept: files, left } = deviceFiles(Array.from(event.dataTransfer.files));
    if (!files.length) return;
    if (left) toast.warning(leftOutWords(left));
    const place = nameOf(target);
    const id = toast.info(files.length === 1 ? `Adding ${files[0]!.name} to ${place}…` : `Adding ${files.length} files to ${place}…`, { duration: Infinity });
    void (async () => {
      const added = (await bringEach(files, (file) => upload(file, target).catch(() => null))).filter(Boolean).length;
      if (!added) {
        toast.error(files.length === 1 ? `${files[0]!.name} couldn't be added. Check the file type and try again.` : "Those files couldn't be added. Check their types and try again.", { id, duration: 6000 });
        return;
      }
      const message = added === files.length
        ? `${added === 1 ? files[0]!.name : `${added} files`} added to ${place}.`
        : `${added} of ${files.length} files added to ${place}. The others couldn't be read.`;
      toast.success(message, target === here ? { id, duration: 4000 } : { id, action: { label: "Open", onClick: () => onOpen(target) } });
    })();
  }, [here, nameOf, onOpen, upload]);

  return { over, handlers: { onDragEnter, onDragOver, onDragLeave, onDrop } };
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
