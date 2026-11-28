import "server-only";

import { requireAccount } from "@/lib/auth-server";
import { connectorGateway } from "../gateway";
import { googleClient, type GoogleConnection } from "./api";

/** The signed-in student's own Google connection, or a refusal. */
export async function ownGoogleConnection(connectionId: unknown) {
  if (typeof connectionId !== "string" || !connectionId) throw new Error("CONNECTION_NOT_FOUND");
  const account = await requireAccount();
  const connection = await connectorGateway<(GoogleConnection & { provider: string; state: string }) | null>("connection", {
    connectionId,
  });
  if (!connection || connection.accountId !== account.accountId || connection.provider !== "google")
    throw new Error("CONNECTION_NOT_FOUND: Connect Google again.");
  if (connection.state !== "active") throw new Error("CONNECTION_REVOKED: Google no longer accepts this connection. Connect again.");
  return { account, connection, client: googleClient(connection) };
}
