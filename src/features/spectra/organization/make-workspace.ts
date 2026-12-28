"use client";

import { useMutation } from "convex/react";
import type { Id } from "../../../../convex/_generated/dataModel";
import { api } from "../../../../convex/_generated/api";
import { toast } from "@/components/ui/toast";
import { treeFailureMessage } from "./tree-client";

/*
 * Making a workspace out of what is already there (LIBRARY.md, "Workspaces"):
 * dragged onto "New workspace", or from its menu. One folder becomes the
 * workspace where it is; artifacts, several things or a synced folder go into
 * a new one. Undo puts it all back.
 */

/** Marks where letting go of what is dragged makes a workspace of it. */
export const WORKSPACE_DROP = { "data-workspace-drop": "" } as const;

export function useWorkspaceFrom() {
  const make = useMutation(api.spectraWorkspaces.fromNodes);
  const undo = useMutation(api.spectraWorkspaces.undoFromNodes);
  return async (nodeIds: readonly string[]) => {
    try {
      const { name, workspaceId, nodeId, converted, previous } = await make({ nodeIds: nodeIds as Id<"orgNodes">[] });
      toast.success(converted ? `${name} is now a workspace.` : `Put in a new workspace, “${name}”.`, {
        action: {
          label: "Undo",
          onClick: () =>
            void undo({ workspaceId, nodeId, converted, previous })
              .then(() => toast.success(converted ? `${name} is a folder again.` : "Put back where they were."))
              .catch((error) => toast.error(treeFailureMessage(error, "The workspace stays."))),
        },
      });
      return nodeId as string;
    } catch (error) {
      toast.error(treeFailureMessage(error, "The workspace was not made."));
      return null;
    }
  };
}
