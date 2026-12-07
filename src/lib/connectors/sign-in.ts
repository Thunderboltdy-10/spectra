import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { connectorGateway } from "@/lib/connectors/gateway";
import { STATE_COOKIE, codeHashOf, createState, readState } from "@/lib/connectors/oauth-state";

/*
 * Both ends of a provider sign-in, shared by Microsoft, Google and Notion.
 * The start records the sign-in server-side (convex/connectorSignIns.ts), so
 * the end can find its account even in a browser that has neither Spectra's
 * cookie nor its session: the desktop app opens the provider in the person's
 * own browser, and the answer comes back there. That browser gets a short
 * page saying it is done; the app's window sees the new connection by itself.
 */

export type SignInProvider = "microsoft" | "google" | "notion";

const PROVIDER_NAME: Record<SignInProvider, string> = { microsoft: "Microsoft", google: "Google", notion: "Notion" };

/** A random word the starting page watches the outcome under (connectorSignIns:outcome). */
export function watchOf(value: string | null) {
  return value && /^[A-Za-z0-9_-]{16,64}$/.test(value) ? value : undefined;
}

/** The provider's state for a new sign-in, recorded before the person leaves; the response it goes with sets the cookie. */
export async function startSignIn(input: {
  accountId: string; provider: SignInProvider; returnTo: string; abilities?: string[]; watch?: string;
}) {
  const { watch, ...rest } = input;
  const { state, nonce } = createState(rest);
  const codeHash = codeHashOf(nonce);
  // Without the record only this browser can finish it, as before records existed.
  await connectorGateway("signIn", { action: "start", accountId: input.accountId, provider: input.provider, codeHash, ...(watch ? { watch } : {}) })
    .catch((error) => console.warn("[spectra:connectors] sign-in not recorded", error instanceof Error ? error.message.slice(0, 120) : error));
  return { state, nonce };
}

export function withStateCookie(request: NextRequest, response: NextResponse, nonce: string) {
  response.cookies.set(STATE_COOKIE, nonce, {
    httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", maxAge: 600,
    path: "/api/spectra/connectors",
  });
  return response;
}

export type SignInEnd = {
  provider: SignInProvider;
  accountId: string;
  returnTo: string;
  abilities: string[];
  codeHash: string;
  /** Started in this browser, which is still signed in as that account: the answer goes back to the page. */
  here: boolean;
};

/** The sign-in a provider's answer belongs to, or null when its state is unreadable or past ten minutes. */
export async function readSignIn(request: NextRequest, provider: SignInProvider): Promise<SignInEnd | null> {
  const state = readState(request.nextUrl.searchParams.get("state"), request.cookies.get(STATE_COOKIE)?.value, provider);
  if (!state) return null;
  const account = state.sameBrowser ? await requireAccount().catch(() => null) : null;
  return {
    provider, accountId: state.accountId, returnTo: state.returnTo, abilities: state.abilities, codeHash: state.codeHash,
    here: state.sameBrowser && account?.accountId === state.accountId,
  };
}

/** Keeps the grant for the account that started the sign-in; throws SIGN_IN_EXPIRED when it was used or ran out. */
export async function keepGrant(end: SignInEnd, connection: Record<string, unknown>) {
  return connectorGateway<string>("signIn", {
    action: "finish", accountId: end.accountId, provider: end.provider, codeHash: end.codeHash, sameBrowser: end.here,
    connection: { ...connection, provider: end.provider },
  });
}

const PAGE_SAYS: Record<string, { title: string; text: string }> = {
  connected: { title: "Connected to {name}", text: "You can close this tab and go back to Spectra. It shows the new connection by itself." },
  cancelled: { title: "Nothing was connected", text: "Go back to Spectra and press Connect again when you're ready." },
  failed: { title: "{name} didn't connect", text: "Go back to Spectra and try again." },
  expired: { title: "That sign-in ran out", text: "It lasts ten minutes and works once. Go back to Spectra and press Connect again." },
  scope: { title: "Spectra wasn't given access to your files", text: "Go back to Spectra, connect again and leave that box ticked." },
  school: { title: "Your school's account doesn't allow outside apps yet", text: "Ask your school's IT, or connect a personal account from Spectra." },
};

function escape(text: string) {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** The page a sign-in that ended in another browser shows there. */
function donePage(provider: SignInProvider, outcome: string) {
  const name = PROVIDER_NAME[provider];
  const said = PAGE_SAYS[outcome] ?? PAGE_SAYS.failed!;
  const title = escape(said.title.replace("{name}", name));
  const ok = outcome === "connected";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${title} · Spectra</title><style>
:root{color-scheme:light dark;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:Canvas;color:CanvasText}
main{max-width:26rem;padding:2rem;text-align:left}
.mark{width:.75rem;height:.75rem;border-radius:50%;background:${ok ? "#2f9e6a" : "#c2410c"};margin-bottom:1.25rem}
h1{font-size:1.375rem;line-height:1.3;font-weight:600;margin:0 0 .5rem}
p{font-size:1rem;line-height:1.55;margin:0;opacity:.75}
</style></head><body><main><div class="mark" aria-hidden="true"></div><h1>${title}</h1><p>${escape(said.text)}</p></main></body></html>`;
  const response = new NextResponse(html, { status: ok ? 200 : 400, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  response.cookies.delete({ name: STATE_COOKIE, path: "/api/spectra/connectors" });
  return response;
}

/**
 * The answer to the provider's redirect. In the browser that started it, back
 * to the page with `?connector=…`; anywhere else a page that says so, and the
 * outcome is recorded for the app's window that waits on it.
 */
export async function answerSignIn(request: NextRequest, provider: SignInProvider, end: SignInEnd | null, outcome: string, connectionId?: string) {
  if (end && !end.here && outcome !== "connected")
    await connectorGateway("signIn", { action: "fail", accountId: end.accountId, provider, codeHash: end.codeHash, outcome }).catch(() => undefined);
  const startedHere = end ? end.here : Boolean(request.cookies.get(STATE_COOKIE)?.value);
  if (!startedHere) return donePage(provider, outcome);
  const url = new URL(end?.returnTo ?? "/", request.nextUrl.origin);
  url.searchParams.set("connector", `${provider}-${outcome}`);
  if (connectionId) url.searchParams.set("connection", connectionId);
  const response = NextResponse.redirect(url);
  response.cookies.delete({ name: STATE_COOKIE, path: "/api/spectra/connectors" });
  return response;
}

/** A grant that couldn't be kept: the sign-in was used or ran out, or something else failed. */
export function grantFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("SIGN_IN_EXPIRED") ? "expired" : "failed";
}
