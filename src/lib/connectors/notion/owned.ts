import "server-only";

import { requireAccount } from "@/lib/auth-server";
import { connectorGateway } from "../gateway";
import { notionClient, type NotionConnection } from "./api";

/** The signed-in student's own Notion connection, or a refusal. */
export async function ownNotionConnection(connectionId: unknown) {
  if (typeof connectionId !== "string" || !connectionId) throw new Error("CONNECTION_NOT_FOUND");
  const account = await requireAccount();
  const connection = await connectorGateway<(NotionConnection & { provider: string; state: string }) | null>("connection", {
    connectionId,
  });
  if (!connection || connection.accountId !== account.accountId || connection.provider !== "notion")
    throw new Error("CONNECTION_NOT_FOUND: Connect Notion again.");
  if (connection.state !== "active") throw new Error("CONNECTION_REVOKED: Notion no longer accepts this connection. Connect again.");
  return { account, connection, client: notionClient(connection) };
}
