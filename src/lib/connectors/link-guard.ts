import "server-only";

import { convexMutation, convexQuery } from "@/lib/convex-server";

/*
 * Making a link is several steps in two places (a work here, a binding, a
 * first base, sometimes a new page or file there), so a repeated or
 * concurrent request, or one that stops half way, must not leave a second
 * work, an unbound work or an empty remote file behind. Each route asks
 * `priorLink` first, and undoes its own steps when a later one fails.
 */

export type PriorLink = {
  bindingId: string;
  workId: string;
  connectionId: string;
  externalId: string;
  externalUrl?: string;
  seeded: boolean;
  createdAt: number;
  workLive: boolean;
};

/** A link request runs for at most two minutes; an unseeded link older than this was left behind. */
const ABANDONED_AFTER_MS = 3 * 60_000;

export function existingLink(args: { connectionId: string; externalId?: string; workId?: string }) {
  return convexQuery<typeof args, PriorLink | null>("cloudConnections:existingLink", args);
}

/**
 * What to do with a link that is already there: reuse it (done, or another
 * request is finishing it), or clear it away (left half made, or its work is
 * gone) so this request starts clean. A cleared work stays as it is, unlinked.
 */
export async function priorLink(args: { connectionId: string; externalId?: string; workId?: string }) {
  const prior = await existingLink(args);
  if (!prior) return { reuse: null, cleared: null };
  const young = Date.now() - prior.createdAt < ABANDONED_AFTER_MS;
  if (prior.workLive && (prior.seeded || young)) return { reuse: prior, cleared: null };
  await unlink(prior.bindingId);
  return { reuse: null, cleared: prior };
}

export function unlink(bindingId: string) {
  return convexMutation("cloudConnections:unlink", { bindingId }).catch(() => undefined);
}

/** A work this request made a moment ago and could not link: it goes, so a retry doesn't find two. */
export function discardWork(workId: string) {
  return convexMutation("spectraArtifacts:permanentlyDelete", { artifactId: workId }).catch(() => undefined);
}

export const alreadyLinked = (error: unknown) => String(error instanceof Error ? error.message : error).includes("ALREADY_LINKED");
