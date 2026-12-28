import { NextResponse } from "next/server";
import { requireActor } from "@/lib/auth-server";
import { oneRuntimeStatus, runtimeStatus, setupRuntime, warmRuntime } from "@/features/spectra/ai/harness/subscription-runtime";

export const dynamic = "force-dynamic";

/* What this person's computer offers: Codex and Claude Code, installed, logged in, which models. */
export async function GET(request: Request) {
  const actor = await requireActor();
  const asked = new URL(request.url).searchParams;
  const only = asked.get("runtime");
  const usage = asked.get("usage") === "1";
  const account = String(actor.accountId);
  return NextResponse.json(only === "codex" || only === "claude" ? await oneRuntimeStatus(only, account, usage) : await runtimeStatus(account, usage));
}

/*
 * Start the person's runtime as the composer takes focus, so the first turn does not wait for it.
 * With `setup`, ask Bridge to open a terminal that installs that CLI and logs in, or only logs in.
 */
export async function POST(request: Request) {
  const actor = await requireActor();
  const body = (await request.json().catch(() => null)) as { runtime?: unknown; setup?: unknown; action?: unknown } | null;
  if (body?.setup === "codex" || body?.setup === "claude") {
    const action = body.action === "login" || body.action === "install-quiet" ? body.action : "install";
    return NextResponse.json(await setupRuntime(body.setup, action, String(actor.accountId)));
  }
  if (body?.runtime === "codex") await warmRuntime("codex", String(actor.accountId));
  return new NextResponse(null, { status: 204 });
}
