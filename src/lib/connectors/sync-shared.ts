import "server-only";

import { createHash } from "node:crypto";
import { documentBlocksFromJson } from "@/features/spectra/lenses/document-projection";
import { documentContentToProseMirrorJson } from "@/features/spectra/work/models/yjs/document-adapter";

/*
 * What every connector's sync shares: reading the last agreed base, and the
 * document editor JSON of a Spectra document whichever way it is stored.
 */

export async function loadBaseJson<T extends { version: number }>(url: string | null): Promise<T | null> {
  if (!url) return null;
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`CONNECTOR_BASE_UNAVAILABLE: ${response.status}`);
  const value = (await response.json()) as T;
  return value && typeof value === "object" && typeof value.version === "number" ? value : null;
}

/** The editor JSON of a document's content, whichever form it is stored in. */
export function editorDocument(content: Record<string, unknown>) {
  const tiptap = content.tiptap as { type?: string } | undefined;
  return tiptap?.type === "doc" ? tiptap : documentContentToProseMirrorJson(content);
}

export function documentContent(current: Record<string, unknown>, doc: unknown) {
  const { outline: _outline, nativeIntent: _intent, ...rest } = current;
  return { ...rest, tiptap: doc, blocks: documentBlocksFromJson(doc as never) };
}

export const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
};

export const hashOf = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("base64url");

/** "1 thing changed in both places…", for the binding's note. */
export function conflictNote(count: number, provider: string, thing = "block") {
  if (!count) return undefined;
  return count === 1
    ? `One ${thing} changed in both places; ${provider}'s version was kept and Spectra's is in this work's history.`
    : `${count} ${thing}s changed in both places; ${provider}'s versions were kept and Spectra's are in this work's history.`;
}

/** Retries a sync whose Spectra head or remote moved under it; the next pass starts from both fresh. */
export async function withFreshRetries<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt < 2 && /CONNECTOR_HEAD_STALE|COLLABORATION_BASE_STATE_STALE|CONNECTOR_REMOTE_MOVED/.test(String(error))) continue;
      throw error;
    }
  }
}
