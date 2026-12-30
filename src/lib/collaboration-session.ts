import "server-only";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import {
  collaborationDocumentName,
  collaborationProtocolVersion,
  COLLABORATION_SESSION_TTL_MS,
  signCollaborationSession,
} from "@/lib/collaboration-token";
import { DEVICE_ROOM_URL } from "@/features/spectra/collaboration/device-bytes";

type Access = { allowed: boolean; level: "read" | "modify" | null };

export type SessionArtifact = {
  _id: string;
  blueprintKey: string;
  storageHome?: "device";
  storageStoreId?: string;
  storageSeeded?: boolean;
  title: string;
  summary?: string;
  tags?: string[];
  schemaVersion?: number;
  content?: unknown;
};

/** What the page asked to join, checked. */
export function collaborationSessionInput(body: Record<string, unknown>) {
  const artifactId = typeof body.artifactId === "string" ? body.artifactId.trim() : "";
  const partitionKey =
    typeof body.partitionKey === "string" && body.partitionKey.trim() ? body.partitionKey.trim().slice(0, 180) : "root";
  const clientId = typeof body.clientId === "string" ? body.clientId.trim().slice(0, 180) : "";
  const schemaVersion =
    typeof body.schemaVersion === "number" && Number.isSafeInteger(body.schemaVersion) ? Math.max(1, body.schemaVersion) : 1;
  if (!artifactId || !clientId)
    throw new Error("COLLABORATION_SESSION_INVALID: Artifact and client identity are required.");
  return { artifactId, partitionKey, clientId, schemaVersion };
}

/**
 * A person's way into a work's room: their access is read fresh each time, as
 * them. Used by Spectra's own editor and by the view inside an assistant.
 */
export async function issueCollaborationSession(input: {
  actor: { accountId: string; schoolId: string; name: string };
  artifact: SessionArtifact;
  partitionKey: string;
  clientId: string;
  schemaVersion: number;
  url: string;
  /** Set when an assistant's view asks: the room is then only open while that permission is. */
  grantId?: string;
  /** Whoever they are, this page may only read. */
  looking?: boolean;
}) {
  const { actor, artifact, partitionKey, clientId, schemaVersion } = input;
  const artifactId = artifact._id;
  const resourceType = artifact.blueprintKey === "agent" ? "agent" : "artifact";
  const readAccess = async (): Promise<Access> => {
    const access = await convexQuery<Record<string, unknown>, Access>("authority:access", { resourceType, resourceId: artifactId });
    return input.looking && access.level ? { ...access, level: "read" } : access;
  };
  const forbidden = () => new Error("COLLABORATION_SESSION_FORBIDDEN: You no longer have access to this artifact.");
  const documentName = collaborationDocumentName(artifactId, partitionKey, artifact.blueprintKey);
  const common = {
    documentName,
    provider: "self_hosted_yjs" as const,
    expiresInMs: COLLABORATION_SESSION_TTL_MS,
    accountId: actor.accountId,
    displayName: actor.name,
  };
  if (artifact.storageHome === "device") {
    const access = await readAccess();
    if (!access.allowed || !access.level) throw forbidden();
    return {
      ...common,
      token: "",
      url: DEVICE_ROOM_URL,
      level: access.level,
      device: {
        storeId: artifact.storageStoreId ?? "",
        storageSeeded: artifact.storageSeeded === true,
        seed: {
          typeKey: artifact.blueprintKey,
          title: artifact.title,
          summary: artifact.summary,
          tags: artifact.tags ?? [],
          schemaVersion: artifact.schemaVersion ?? schemaVersion,
          content: artifact.content,
        },
      },
    };
  }
  const [room, access] = await Promise.all([
    convexMutation<Record<string, unknown>, { roomId: string; policyVersion: number; schemaVersion?: number }>(
      "collaboration:ensureRoom",
      { artifactId, partitionKey, schemaVersion },
    ),
    readAccess(),
  ]);
  if (!access.allowed || !access.level) throw forbidden();
  const token = await signCollaborationSession({
    artifactId,
    roomId: room.roomId,
    partitionKey,
    documentName,
    accountId: actor.accountId,
    schoolId: actor.schoolId,
    clientId,
    displayName: actor.name,
    ...(input.grantId ? { grantId: input.grantId } : {}),
    level: access.level,
    policyVersion: room.policyVersion,
    schemaVersion: room.schemaVersion ?? schemaVersion,
    protocolVersion: collaborationProtocolVersion(),
    permissionEpoch: room.policyVersion,
    actorKind: "human",
    access: access.level === "modify" ? "edit" : "read_only",
    internalCapabilities: access.level === "modify" ? ["view", "edit", "interact", "ai_mutate"] : ["view", "interact"],
  });
  return { ...common, token, url: input.url, level: access.level };
}
