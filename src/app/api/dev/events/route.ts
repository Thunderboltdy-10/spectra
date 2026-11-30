import { NextResponse } from "next/server";

/*
 * /dev/events' "Send a test event" (docs/workspace/03, "Developing and
 * testing"): forwards to the local events Worker's /test route, which signs a
 * ping exactly as the provider would and runs it through the whole pipeline.
 * Development only; the Worker answers /test only with LOCAL=1.
 */

const WORKER = process.env.SPECTRA_EVENTS_WORKER_URL?.trim() || "http://127.0.0.1:8787";
const PROVIDERS = new Set(["google", "microsoft", "notion"]);

export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") return new NextResponse(null, { status: 404 });
  const input = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const provider = typeof input.provider === "string" && PROVIDERS.has(input.provider) ? input.provider : null;
  if (!provider) return NextResponse.json({ ok: false, said: "Pick Google, Microsoft or Notion." }, { status: 400 });
  const text = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 200) : "");
  try {
    const response = await fetch(`${WORKER}/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider, connectionId: text(input.connectionId), workspaceId: text(input.workspaceId), pageId: text(input.pageId) }),
      signal: AbortSignal.timeout(10_000),
    });
    const said = (await response.text()).slice(0, 300);
    return NextResponse.json({ ok: response.ok, status: response.status, said: said || (response.ok ? "Sent." : `The Worker answered ${response.status}.`) });
  } catch {
    return NextResponse.json({ ok: false, said: "The events Worker isn't running. Start it with npm run dev in workers/events." }, { status: 502 });
  }
}
