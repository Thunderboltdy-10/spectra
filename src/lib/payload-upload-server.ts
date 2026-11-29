import "server-only";

import { convexMutation } from "@/lib/convex-server";

/*
 * Sends one file's bytes to wherever Convex keeps payloads: the blob Worker
 * (R2) when it is set up, Convex storage otherwise (docs/workspace/06-data.md,
 * "Bytes go to R2"). The answer is a Worker receipt or a storage id, and
 * `payloads:put` checks whichever came back against the size and hash.
 */
export async function sendPayload(input: {
  workId: string;
  bytes: Uint8Array;
  mediaType: string;
  hash: string;
  /** The error code thrown when the bytes did not arrive. */
  failure: string;
}) {
  const address = await convexMutation<{ workId: string }, string>("payloads:issueUpload", { workId: input.workId });
  const sent = await fetch(address, {
    method: "POST",
    headers: { "Content-Type": input.mediaType },
    body: new Uint8Array(input.bytes) as unknown as BodyInit,
  });
  const stored = (await sent.json().catch(() => null)) as { storageId?: string; receipt?: string } | null;
  if (!sent.ok || !(stored?.storageId || stored?.receipt)) throw new Error(input.failure);
  return convexMutation<Record<string, unknown>, { payloadRef: string; deduplicated: boolean }>("payloads:put", {
    workId: input.workId,
    hash: input.hash,
    ...(stored.receipt ? { receipt: stored.receipt } : { storageId: stored.storageId }),
    bytes: input.bytes.byteLength,
    mediaType: input.mediaType.slice(0, 120),
  });
}
