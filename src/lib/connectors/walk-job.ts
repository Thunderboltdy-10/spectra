import "server-only";

import { asOwner } from "@/lib/scheduled-callback";
import { WALK_SERVER_ROUND, continueFolderImport, recordWalkFailure } from "./folder-import";
import { connectorGateway } from "./gateway";
import type { MicrosoftConnection } from "./microsoft/api";
import type { GoogleConnection } from "./google/api";

/*
 * A round of a synced folder's walk on the server, as the person whose folder
 * it is (convex/sourceMountsShared.ts `sendWalk`): a folder comes in at full
 * speed and new files keep coming with no Spectra open. The folder's row says
 * when the next round goes; Convex asks for it.
 */

type Connection = (MicrosoftConnection | GoogleConnection) & { provider: string; state: string };

export function walkFolderJob(job: { sourceMountId: string; connectionId: string; provider: "microsoft" | "google"; clerkId: string }) {
  return asOwner(job.clerkId, async (): Promise<{ state: "done" | "more" | "busy" | "failed" }> => {
    const { sourceMountId } = job;
    let port;
    try {
      const connection = await connectorGateway<Connection | null>("connection", { connectionId: job.connectionId });
      if (!connection || connection.provider !== job.provider) throw new Error("CONNECTION_NOT_FOUND");
      if (connection.state !== "active") throw new Error("CONNECTION_REVOKED");
      port = job.provider === "microsoft" ? await oneDrive(connection as MicrosoftConnection, sourceMountId) : await drive(connection as GoogleConnection, sourceMountId);
    } catch (error) {
      await recordWalkFailure(sourceMountId, error);
      return { state: "failed" };
    }
    // A round that fails tells the folder's row itself: why, and when it goes on.
    const round = await continueFolderImport({ sourceMountId, budget: WALK_SERVER_ROUND, port }).catch(() => null);
    return { state: !round ? "failed" : round.busy ? "busy" : round.stuck ? "failed" : round.more ? "more" : "done" };
  });
}

async function oneDrive(connection: MicrosoftConnection, sourceMountId: string) {
  const [{ graphClient }, { oneDrivePort }] = await Promise.all([import("./microsoft/api"), import("./microsoft/bring-in")]);
  const owner = { connection, client: graphClient(connection) };
  return (marks: Readonly<Record<string, string>>) => oneDrivePort(owner, { copy: false, sourceMountId, marks });
}

async function drive(connection: GoogleConnection, sourceMountId: string) {
  const [{ googleClient }, { drivePort }] = await Promise.all([import("./google/api"), import("./google/bring-in")]);
  const owner = { connection, client: googleClient(connection) };
  return (marks: Readonly<Record<string, string>>) => drivePort(owner, { copy: false, sourceMountId, marks });
}
