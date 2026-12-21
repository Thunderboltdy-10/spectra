import { NextRequest } from "next/server";
import { requireActor } from "@/lib/auth-server";
import { convexQuery } from "@/lib/convex-server";
import { collaborationGatewayUrl } from "@/lib/collaboration-token";
import { collaborationSessionInput, issueCollaborationSession, type SessionArtifact } from "@/lib/collaboration-session";
import { ok } from "@/lib/http";
import { withRouteErrorHandling } from "@/lib/route-handler";

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async (logger) => {
    const actor = await requireActor({ fresh: true });
    const { artifactId, partitionKey, clientId, schemaVersion } = collaborationSessionInput(
      (await request.json()) as Record<string, unknown>,
    );
    let artifact: SessionArtifact;
    try {
      artifact = await convexQuery<Record<string, unknown>, SessionArtifact>("spectraArtifacts:get", { artifactId });
    } catch (error) {
      logger.warn("Collaboration artifact lookup failed", {
        artifactId,
        message: error instanceof Error ? error.message : "Unknown lookup failure",
      });
      throw error;
    }
    const requestHost = request.headers.get("host")?.trim() ?? "";
    const isLocalRequestHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(requestHost);
    const url = isLocalRequestHost
      ? `${request.nextUrl.protocol === "https:" ? "wss" : "ws"}://${requestHost}/_spectra/realtime`
      : collaborationGatewayUrl();
    const session = await issueCollaborationSession({ actor, artifact: { ...artifact, _id: artifactId }, partitionKey, clientId, schemaVersion, url });
    if (!("device" in session)) logger.info("Collaboration session issued", { provider: "hocuspocus", url });
    return ok(session);
  }, request);
}
