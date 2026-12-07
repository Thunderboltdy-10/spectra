"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConvex } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { IconName } from "@/components/icons/glyphs";
import { importCloud, searchNotionPages } from "../connectors/cloud-links";
import { useConnectedSources, type ConnectedSource } from "../organization/connected-section";
import type { OutsideFind } from "./find-rows";

/*
 * "Not in your Library yet" (docs/workspace/01-map.md, Ctrl+K): pages in a
 * connected Notion found by their title, minus the ones already linked, each
 * with Add. Google Drive can only be looked in through its own picker, so it
 * is offered as "Look in Google Drive", which opens the Add sheet there.
 */

const AFTER_MS = 280;
const MOST = 5;
const pageKey = (id: string) => id.replace(/-/g, "").toLowerCase();
const connectionIdOf = (source: ConnectedSource) => source.key.slice("cloud:".length);

export function useOutsideFinds(query: string, open: boolean) {
  const convex = useConvex();
  const connected = useConnectedSources();
  const sources = useMemo(() => ((connected?.sources ?? []) as ConnectedSource[]).filter((source) => source.state !== "no-access"), [connected]);
  const notion = useMemo(() => sources.filter((source) => source.kind === "notion"), [sources]);
  const [found, setFound] = useState<{ query: string; finds: OutsideFind[] } | null>(null);
  const [searching, setSearching] = useState(false);
  // What is already linked, read once each time the box opens.
  const linked = useRef<Map<string, Set<string>> | null>(null);
  const [states, setStates] = useState<Record<string, Pick<OutsideFind, "state" | "workId">>>({});
  const wanted = query.trim();

  useEffect(() => {
    if (!open) {
      linked.current = null;
      setStates({});
      setFound(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || wanted.length < 2 || !notion.length) {
      setSearching(false);
      return;
    }
    let live = true;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      if (!linked.current) {
        const entries = await Promise.all(
          notion.map(async (source) => {
            const data = await convex.query(api.connections.source, { key: source.key }).catch(() => null);
            const ids = new Set(((data as { linked?: Array<{ externalId: string }> } | null)?.linked ?? []).map((link) => pageKey(link.externalId)));
            return [source.key, ids] as const;
          }),
        );
        linked.current = new Map(entries);
      }
      const answers = await Promise.all(
        notion.map((source) =>
          searchNotionPages(connectionIdOf(source), wanted)
            .then((answer) =>
              answer.pages
                .filter((page) => !linked.current?.get(source.key)?.has(pageKey(page.id)))
                .map((page): OutsideFind => ({ id: page.id, title: page.title, sourceKey: source.key, sourceName: source.name, glyph: "notion", state: "ready" })),
            )
            .catch(() => [] as OutsideFind[]),
        ),
      );
      if (!live) return;
      setFound({ query: wanted, finds: answers.flat().slice(0, MOST) });
      setSearching(false);
    }, AFTER_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [convex, notion, open, wanted]);

  const finds = useMemo(() => {
    if (!found || found.query !== wanted) return [];
    return found.finds.map((find) => ({ ...find, ...states[`${find.sourceKey}:${find.id}`] }));
  }, [found, states, wanted]);

  const looks = useMemo(
    () =>
      wanted.length >= 2
        ? sources.filter((source) => source.kind === "google").map((source) => ({ sourceKey: source.key, name: "Google Drive", glyph: "drive" as IconName }))
        : [],
    [sources, wanted],
  );

  /** Adds one, synced both ways, at the top of the Library. */
  const add = useCallback(async (find: OutsideFind) => {
    const key = `${find.sourceKey}:${find.id}`;
    setStates((current) => ({ ...current, [key]: { state: "adding" } }));
    try {
      const result = await importCloud({ provider: "notion", connectionId: find.sourceKey.slice("cloud:".length), externalId: find.id });
      if (!result.workId) throw new Error("That couldn't be brought in. Try again.");
      const workId = result.workId;
      setStates((current) => ({ ...current, [key]: { state: "added", workId } }));
      linked.current?.get(find.sourceKey)?.add(pageKey(find.id));
      return workId;
    } catch (error) {
      setStates((current) => ({ ...current, [key]: { state: "ready" } }));
      throw error;
    }
  }, []);

  return { finds, looks, searching, add, hasComputer: sources.some((source) => source.kind === "computer") };
}
