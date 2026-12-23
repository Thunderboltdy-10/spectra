"use client";

import { Star } from "@/components/icons/glyph-icons";
import { toast } from "@/components/ui/toast";
import { useTreeActions, useTreePlacement } from "../organization/tree-client";
import { WorkbarMenuAction } from "./artifact-workbar";

/**
 * Add to Favorites, as a card's menu has it in the Library. It lives inside the
 * work's More menu, so its one read of where the work sits runs only while
 * that menu is open.
 */
export function FavoriteAction({ workId }: { workId: string }) {
  const placement = useTreePlacement("work", workId);
  const { setPinned } = useTreeActions();
  const node = placement?.node;
  if (!node) return null;
  const pinned = node.pinned === true;
  return (
    <WorkbarMenuAction
      onSelect={() =>
        void setPinned(node.nodeId, !pinned).then(
          () => toast.success(pinned ? "Removed from Favorites." : "Added to Favorites."),
          () => toast.error("Favorites couldn't be changed. Try again."),
        )
      }
    >
      <Star className="h-4 w-4" /> {pinned ? "Remove from Favorites" : "Add to Favorites"}
    </WorkbarMenuAction>
  );
}
