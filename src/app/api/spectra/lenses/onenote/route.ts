import { NextResponse } from "next/server";
import * as z from "zod";
import type { Id } from "../../../../../../convex/_generated/dataModel";
import { humanizePublicFailure } from "@/features/spectra/bridge/humanize";
import { OnenotePackageError } from "@/features/spectra/lenses/onenote/package";
import { materializeOnenoteArtifact, openOnenoteArtifact, reconcileOnenote } from "@/features/spectra/lenses/onenote/server";

export const runtime = "nodejs";
export const maxDuration = 120;

const schema = z.discriminatedUnion("action", [
  // `quiet`: read ahead of anyone opening it, so no computer is asked for a page it has not sent.
  z.object({ action: z.literal("open"), artifactId: z.string().min(1), quiet: z.boolean().optional() }),
  z.object({ action: z.literal("materialize"), artifactId: z.string().min(1), content: z.unknown().optional() }),
  // OneNote and Spectra never conflict (see server.ts), so a resolution is
  // accepted for the shared client but changes nothing.
  z.object({ action: z.literal("reconcile"), artifactId: z.string().min(1), resolution: z.enum(["local", "spectra"]).optional() }),
]);

function errorCode(error: unknown) {
  if (error instanceof OnenotePackageError) return error.code;
  const data = (error as { data?: unknown } | null)?.data;
  const message = typeof data === "string" ? data : error instanceof Error ? error.message : String(error);
  // Convex wraps a function's error: "[Request ID: …] Server Error", then "Uncaught Error: CODE".
  return /(?:^|Error: )([A-Z][A-Z0-9_]{2,80})\b/m.exec(message)?.[1] ?? "ONENOTE_LENS_FAILED";
}

export async function POST(request: Request) {
  try {
    const input = schema.parse(await request.json());
    const workId = input.artifactId as Id<"spectraArtifacts">;
    if (input.action === "open") return NextResponse.json(await openOnenoteArtifact(workId, input.quiet === true));
    if (input.action === "materialize") return NextResponse.json(await materializeOnenoteArtifact(workId));
    const recorded = await reconcileOnenote(workId);
    if (recorded.duplicate) return NextResponse.json({ state: "current", durableNative: true, receipt: recorded.receipt, attribution: recorded.attribution });
    return NextResponse.json({
      state: recorded.state, durableNative: true, receipt: recorded.receipt,
      ...(recorded.state === "applied" ? { projection: recorded.content, attribution: recorded.attribution } : {
        conflict: { regionIds: recorded.conflictRegionIds, message: "OneNote and Spectra changed the same notes. Choose which version to keep." },
      }),
    });
  } catch (error) {
    const code = errorCode(error);
    console.error("[onenote lens]", code);
    return NextResponse.json(
      { error: code, message: humanizePublicFailure(error, "OneNote") },
      { status: code === "MATERIALIZATION_BASE_STALE" ? 425 : /NATIVE_RECONCILIATION_BUSY|EXTERNAL_RESOLUTION_STALE|EXTERNAL_NATIVE_BASE_CHANGED/.test(String(error)) ? 409 : 400 },
    );
  }
}
