import type { ConvexReactClient } from "convex/react";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { treeFailureMessage } from "../organization/tree-client";
import type { BridgeFile } from "./client";

const FIRST_LOOK_MS = 2_500;
const LONGEST_WAIT_MS = 20_000;
const GIVE_UP_MS = 5 * 60_000;

/** The wait before the next look: 2.5 s, then half again each time, at most 20 s. */
export function nextLookAfter(looks: number) {
  return Math.min(LONGEST_WAIT_MS, Math.round(FIRST_LOOK_MS * 1.5 ** Math.max(0, looks - 1)));
}

/**
 * Put what was picked through Bridge where the person sent it, or, with no
 * target, where its name and what is like it say it belongs. Something new
 * moves there: it only just landed at the top of the Library, or in the place
 * its folder lands. Something Spectra already had stays where it is and also
 * shows in the place. Files still arriving are placed as they appear: they
 * get read on the computer first, so nothing can name them yet. Each look
 * waits longer than the one before, and after five minutes it stops; a file
 * that arrives later is still in the Library, just not placed.
 */
export async function placeWhenSynced(
  convex: ConvexReactClient,
  files: readonly BridgeFile[],
  targetNodeId: string | null,
  options: { isNew: (file: BridgeFile) => boolean } = { isNew: () => true },
): Promise<void> {
  let waiting = files.slice(0, 100);
  const startedAt = Date.now();
  let looks = 0;
  while (waiting.length && Date.now() - startedAt < GIVE_UP_MS) {
    looks += 1;
    const found = await convex.query(api.bridge.syncedNodes, { items: waiting }).catch(() => null);
    const stillWaiting: BridgeFile[] = [];
    for (const [index, file] of waiting.entries()) {
      const node = found?.[index];
      if (!node) {
        stillWaiting.push(file);
        continue;
      }
      try {
        // A folder that turned out to be one already here (the same OneDrive folder) keeps its place.
        if (("shared" in node && node.shared) || (!targetNodeId && !(options.isNew(file) && node.loose))) continue;
        const target = targetNodeId ?? (await convex.action(api.placement.guess, { items: [{ name: node.name, syncs: true }] }).catch(() => []))[0]?.nodeId;
        if (!target || target === node.nodeId) continue;
        if (options.isNew(file))
          await convex.mutation(api.orgTree.move, { nodeIds: [node.nodeId as Id<"orgNodes">], parentId: target });
        else if (targetNodeId)
          await convex.mutation(api.orgTree.createReference, { targetNodeId: node.nodeId as Id<"orgNodes">, parentId: targetNodeId });
      } catch (error) {
        toast.error(treeFailureMessage(error, `Couldn't add ${node.name} here.`));
      }
    }
    waiting = stillWaiting;
    if (waiting.length) await new Promise((resolve) => setTimeout(resolve, nextLookAfter(looks)));
  }
  if (waiting.length) {
    const name = waiting.length === 1 ? waiting[0]!.relativePath.split("/").pop() || "That folder" : `${waiting.length} of the items you chose`;
    toast.error(`${name} hasn't arrived yet, so it isn't here.`, { description: "A folder shows once Spectra has a file from it." });
  }
}
