"use client";

import { useSyncExternalStore } from "react";
import { toast } from "@/components/ui/toast";
import { treeFailureMessage, useTreeActions } from "./tree-client";

/*
 * Making a folder out of things (LIBRARY.md, "Folders"): one card dropped on
 * another, or everything picked. The folder is made where the first of them
 * lives with a name suggested, and its card asks for the name in place.
 */

let naming: string | null = null;
/** Each folder's card on the page, and how to tell it. */
const watchers = new Map<() => void, string>();

/** Asks for a folder's name on its own card, wherever that card shows. */
export function nameFolder(nodeId: string | null) {
  naming = nodeId;
  watchers.forEach((_, tell) => tell());
}

export function useNamingFolder(nodeId: string) {
  return useSyncExternalStore(
    (tell) => {
      watchers.set(tell, nodeId);
      return () => void watchers.delete(tell);
    },
    () => naming === nodeId,
    () => false,
  );
}

export function useFolderOf() {
  const actions = useTreeActions();
  return async (nodeIds: string[], name?: string) => {
    try {
      const made = await actions.folderOf(nodeIds, name);
      if (!name) {
        nameFolder(made.nodeId);
        // Its card may be on another page: then the suggested name stands, and nothing asks for it later.
        setTimeout(() => {
          if (naming === made.nodeId && ![...watchers.values()].includes(made.nodeId)) nameFolder(null);
        }, 4_000);
      }
      toast.success(`${nodeIds.length} items put in a new folder, “${made.name}”.`, {
        action: {
          label: "Undo",
          onClick: () =>
            void actions
              .undoFolderOf(made.nodeId, made.previous)
              .then(() => toast.success("Put back where they were."))
              .catch((error) => toast.error(treeFailureMessage(error, "They stayed in the folder."))),
        },
      });
      return made.nodeId as string;
    } catch (error) {
      toast.error(treeFailureMessage(error, "The folder was not made."));
      return null;
    }
  };
}
