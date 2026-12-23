import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

/*
 * A small MCP Apps host for testing Spectra's view without ChatGPT or Claude:
 *
 *   node scripts/local/mcp-host/server.mjs [--mcp http://localhost:3010]
 *
 * Open http://localhost:3020/?seat=ana, press Connect, and call tools by hand.
 * Each seat is its own sign-in, kept in this process only. The view runs on
 * another origin, in a sandboxed frame with the CSP its resource declares.
 * It has no model: it shows what the view and the tools do, never whether a
 * sentence would have found them.
 */

const mcp = process.argv.includes("--mcp") ? process.argv[process.argv.indexOf("--mcp") + 1] : "http://localhost:3010";
const HOST = 3020;
const SANDBOX = 3021;
const callback = `http://localhost:${HOST}/callback`;
const seats = new Map();
const waiting = new Map();
const views = new Map();

const page = await build({
  entryPoints: [resolve(fileURLToPath(import.meta.url), "..", "page.ts")],
  bundle: true,
  format: "esm",
  write: false,
  define: { "process.env.NODE_ENV": '"production"' },
});

const readBody = async (request) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
};
const json = (response, body, status = 200) => response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));

async function startSignIn(seat) {
  const client = await (
    await fetch(`${mcp}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Reference host", redirect_uris: [callback] }) })
  ).json();
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("base64url");
  waiting.set(state, { seat, verifier, clientId: client.client_id });
  const url = new URL(`${mcp}/oauth/authorize`);
  for (const [name, value] of Object.entries({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: callback,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    scope: "work.read work.write",
    resource: `${mcp}/mcp`,
    state,
  }))
    url.searchParams.set(name, value);
  return url.toString();
}

async function finishSignIn(params) {
  const asked = waiting.get(params.get("state"));
  waiting.delete(params.get("state"));
  if (!asked) return "/";
  if (params.get("code")) {
    const answer = await fetch(`${mcp}/oauth/token`, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "authorization_code", code: params.get("code"), code_verifier: asked.verifier, client_id: asked.clientId, redirect_uri: callback }),
    });
    if (answer.ok) seats.set(asked.seat, { ...(await answer.json()), clientId: asked.clientId });
  }
  return `/?seat=${asked.seat}`;
}

let calls = 0;
async function call(seat, method, params) {
  const answer = await fetch(`${mcp}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-11-25",
      ...(seats.get(seat) ? { authorization: `Bearer ${seats.get(seat).access_token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: (calls += 1), method, params }),
  });
  const text = await answer.text();
  const data = text.startsWith("{") ? text : (/^data: (.+)$/m.exec(text)?.[1] ?? "{}");
  return { status: answer.status, body: JSON.parse(data) };
}

createServer(async (request, response) => {
  const url = new URL(request.url, `http://localhost:${HOST}`);
  if (url.pathname === "/page.js") return response.writeHead(200, { "content-type": "text/javascript" }).end(page.outputFiles[0].contents);
  if (url.pathname === "/connect") return response.writeHead(302, { location: await startSignIn(url.searchParams.get("seat") ?? "ana") }).end();
  if (url.pathname === "/callback") return response.writeHead(302, { location: await finishSignIn(url.searchParams) }).end();
  if (url.pathname === "/rpc" && request.method === "POST") {
    if (request.headers.origin !== `http://localhost:${HOST}`) return json(response, {}, 403);
    const { seat, method, params } = JSON.parse(await readBody(request));
    return json(response, await call(seat, method, params));
  }
  if (url.pathname === "/view" && request.method === "POST") {
    if (request.headers.origin !== `http://localhost:${HOST}`) return json(response, {}, 403);
    const { html, csp } = JSON.parse(await readBody(request));
    const id = randomBytes(8).toString("hex");
    views.set(id, { html, csp });
    return json(response, { address: `http://127.0.0.1:${SANDBOX}/${id}` });
  }
  if (url.pathname !== "/") return response.writeHead(404).end();
  response
    .writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" })
    .end(
      `<!doctype html><title>Reference host</title><body data-connected="${seats.has(url.searchParams.get("seat") ?? "ana")}"><script type="module" src="/page.js"></script></body>`,
    );
}).listen(HOST, "localhost", () => console.log(`Reference host on http://localhost:${HOST}/?seat=ana, talking to ${mcp}`));

createServer((request, response) => {
  const view = views.get(request.url.slice(1));
  if (!view) return response.writeHead(404).end();
  const list = (domains = []) => domains.join(" ");
  const { connectDomains, resourceDomains, frameDomains } = view.csp ?? {};
  response
    .writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": [
        "default-src 'none'",
        `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' ${list(resourceDomains)}`,
        // As ChatGPT has it: a worker starts from the page's own blob, and its opening imports count as workers too.
        "worker-src blob:",
        `style-src 'self' 'unsafe-inline' ${list(resourceDomains)}`,
        `img-src 'self' data: blob: ${list(resourceDomains)}`,
        `font-src 'self' data: ${list(resourceDomains)}`,
        `media-src 'self' data: blob: ${list(resourceDomains)}`,
        `connect-src 'self' ${list(connectDomains)}`,
        `frame-src ${list(frameDomains) || "'none'"}`,
        "object-src 'none'",
        "base-uri 'self'",
      ].join("; "),
    })
    .end(view.html);
}).listen(SANDBOX, "127.0.0.1");
