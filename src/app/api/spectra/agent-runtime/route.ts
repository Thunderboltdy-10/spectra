import { NextResponse, after } from "next/server";
import { requireActor } from "@/lib/auth-server";
import { oneRuntimeStatus, readSignInAsk, runtimeStatus, setupRuntime, signInFromAfar, updateProgram, warmRuntime } from "@/features/spectra/ai/harness/subscription-runtime";
import { forgetDeletedThreads } from "../run/harness/agent-forgets";
import { notePrograms } from "./note-programs";

export const dynamic = "force-dynamic";

/* What this person's computer offers: Codex and Claude Code, installed, logged in, which models. `seen`: the last answer, to wait for the one after it. */
export async function GET(request: Request) {
  const actor = await requireActor();
  const asked = new URL(request.url).searchParams;
  const only = asked.get("runtime");
  const usage = asked.get("usage") === "1";
  const account = String(actor.accountId);
  const seen = Number(asked.get("seen")) || undefined;
  // Conversations of threads deleted while that computer was off go now that it answers.
  after(() => forgetDeletedThreads(actor.clerkId, account).catch(() => undefined));
  const status = only === "codex" || only === "claude" ? await oneRuntimeStatus(only, account, usage, seen) : await runtimeStatus(account, usage, seen);
  // The next run and every open page know it from here, also with that computer off.
  after(() => notePrograms(actor.clerkId, account, status).catch(() => undefined));
  return NextResponse.json(status);
}

/*
 * With `signIn`, go on with a sign-in to Codex on the person's own computer from this other device. Only what holds
 * no secret passes here: a code or a key is refused (readSignInAsk), and goes from the page to that computer itself.
 * Start the person's runtime as the composer takes focus, so the first turn does not wait for it.
 * With `update`, bring the copy of Codex or Claude Code on that computer up to date. Its Spectra for desktop knows how.
 * With `setup`, ask Bridge to open a terminal that installs that CLI and logs in, or only logs in.
 */
export async function POST(request: Request) {
  const actor = await requireActor();
  const body = (await request.json().catch(() => null)) as { runtime?: unknown; setup?: unknown; action?: unknown; signIn?: unknown; update?: unknown } | null;
  if (body?.signIn !== undefined) {
    const ask = readSignInAsk(body.signIn);
    return ask ? NextResponse.json(await signInFromAfar(ask, String(actor.accountId))) : new NextResponse(null, { status: 400 });
  }
  if (body?.update === "codex" || body?.update === "claude") return NextResponse.json(await updateProgram(body.update, String(actor.accountId)));
  if (body?.setup === "codex" || body?.setup === "claude") {
    const action = body.action === "login" || body.action === "install-quiet" ? body.action : "install";
    return NextResponse.json(await setupRuntime(body.setup, action, String(actor.accountId)));
  }
  if (body?.runtime === "codex") await warmRuntime("codex", String(actor.accountId));
  return new NextResponse(null, { status: 204 });
}
