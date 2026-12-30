import { NextResponse } from "next/server";
import {
  collaborationHealthUrlFromEnv,
  probeConvexDependency,
  probeGatewayDependency,
  webHealthPayload,
} from "@/lib/readiness";

export const dynamic = "force-dynamic";

/** Anybody may ask, so the answer is kept for a moment: a flood asks Convex and the gateway once. */
const KEPT_MS = 5_000;
let kept: { at: number; payload: ReturnType<typeof readPayload> } | null = null;

async function readPayload() {
  const [convex, gateway] = await Promise.all([
    probeConvexDependency(
      process.env.SPECTRA_CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL,
    ),
    probeGatewayDependency(collaborationHealthUrlFromEnv(process.env)),
  ]);
  return webHealthPayload({
    mode: process.env.NODE_ENV === "production" ? "production" : "development",
    convex,
    gateway,
  });
}

export async function GET() {
  if (!kept || Date.now() - kept.at > KEPT_MS) kept = { at: Date.now(), payload: readPayload() };
  return NextResponse.json(await kept.payload, {
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
