"use client";

import { useEffect, useMemo } from "react";
import { api } from "../../../../convex/_generated/api";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import type { TreeNode } from "../organization/tree-client";
import type { TrayRow } from "./tray-model";
import { removeFromTray, useTray } from "./tray-store";

/** What is in the tray, each with its Library row as it is now. What went to the Trash leaves the tray. */
export function useTrayRows(): { rows: TrayRow[]; loading: boolean } {
  const items = useTray((state) => state.items);
  const args = useMemo(
    () => ({ items: items.map(({ key, kind, id, nodeId }) => ({ key, kind, id, ...(nodeId ? { nodeId } : {}) })) }),
    [items],
  );
  const found = useQuery(api.orgTree.rowsForTray, useAuthedArgs(items.length ? args : "skip"));
  useEffect(() => {
    if (found?.gone.length) removeFromTray(found.gone);
  }, [found]);
  return useMemo(() => {
    const byKey = new Map(found?.rows.map((row) => [row.key, row]));
    return {
      loading: items.length > 0 && !found,
      rows: items.map((item) => {
        const row = byKey.get(item.key);
        const node = (row?.node as unknown as TreeNode | undefined) ?? null;
        return {
          item: node ? { ...item, title: node.name, type: node.target?.typeKey ?? node.typeKey ?? item.type } : item,
          node,
          ...(row?.place ? { place: row.place } : {}),
        };
      }),
    };
  }, [found, items]);
}
