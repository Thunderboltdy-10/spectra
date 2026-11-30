import "server-only";

import { requireAccount } from "@/lib/auth-server";
import { connectorGateway } from "../gateway";
import { graphClient, type MicrosoftConnection } from "./api";

/** The signed-in student's own Microsoft connection, or a refusal. */
export async function ownMicrosoftConnection(connectionId: unknown) {
  if (typeof connectionId !== "string" || !connectionId) throw new Error("CONNECTION_NOT_FOUND");
  const account = await requireAccount();
  const connection = await connectorGateway<(MicrosoftConnection & { provider: string; state: string; email?: string }) | null>("connection", {
    connectionId,
  });
  if (!connection || connection.accountId !== account.accountId || connection.provider !== "microsoft")
    throw new Error("CONNECTION_NOT_FOUND: Connect Microsoft again.");
  if (connection.state !== "active") throw new Error("CONNECTION_REVOKED: Microsoft no longer accepts this connection. Connect again.");
  return { account, connection, client: graphClient(connection) };
}
