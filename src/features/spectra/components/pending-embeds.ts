import type { EmbedShown } from "../../../../shared/embed-sections";
import { spectraBus } from "../events";

/*
 * An artifact on its way into another that may not be open yet: chosen from its
 * own menu ("Put in another artifact") or dropped several at a time. The page it
 * goes into takes it once its editor is there (artifact-studio).
 */

export type PendingEmbed = { artifactId: string; shown?: EmbedShown };

const waiting = new Map<string, PendingEmbed[]>();
const listeners = new Set<(hostId: string) => void>();

/** Asks for artifacts to stand at the end of `hostId`, opening it when it isn't open. */
export function embedInto(hostId: string, embeds: readonly PendingEmbed[], open = true) {
  if (!embeds.length) return;
  waiting.set(hostId, [...(waiting.get(hostId) ?? []), ...embeds]);
  if (open) void spectraBus.command("work.open", { workId: hostId, surface: "panel" });
  for (const listener of listeners) listener(hostId);
}

/** What waits for this page, taken once. */
export function takePendingEmbeds(hostId: string): PendingEmbed[] {
  const taken = waiting.get(hostId) ?? [];
  waiting.delete(hostId);
  return taken;
}

/** Not put in after all, because the page closed or started again meanwhile: they wait for it as before. */
export function giveBackEmbeds(hostId: string, embeds: readonly PendingEmbed[]) {
  if (!embeds.length) return;
  waiting.set(hostId, [...embeds, ...(waiting.get(hostId) ?? [])]);
  for (const listener of listeners) listener(hostId);
}

export function onPendingEmbeds(listener: (hostId: string) => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
