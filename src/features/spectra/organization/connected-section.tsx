"use client";

import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { IconName } from "@/components/icons/glyphs";
import { useLastAnswer } from "../data/use-last-answer";
import type { SyncState } from "../sync/states";

/*
 * Each computer and account with files, as the Library reads them: its glyph,
 * tint and state. Its things are ordinary Library items; the list's From
 * column and filter say where each came from.
 */

export type ConnectedSource = {
  key: string;
  kind: "computer" | "notion" | "google" | "microsoft";
  /** The account's own colour (Connections), tinting its glyph. */
  colour?: string;
  glyph: IconName;
  name: string;
  state: SyncState;
  why?: string;
  /** A Microsoft account of someone's own, not a school's or a job's. */
  personal?: boolean;
};

/** Where things are connected: the Connect sheet on Connections. */
export const CONNECT_HREF = "/connections?add=1";

/** The tile's tint per kind, so a computer and an account read apart at a glance. */
export const SOURCE_TINT: Record<ConnectedSource["kind"], string> = {
  computer: "var(--accent-cyan)",
  google: "var(--success)",
  notion: "var(--text-primary)",
  microsoft: "var(--hue-blue)",
};

/** A source's tint: the account's own colour when it has one, else its kind's. */
export function sourceTint(source: Pick<ConnectedSource, "kind" | "colour">) {
  return source.colour ? `var(--hue-${source.colour})` : SOURCE_TINT[source.kind];
}

export function useConnectedSources() {
  return useLastAnswer("connections", useQuery(api.connections.list, {}));
}
