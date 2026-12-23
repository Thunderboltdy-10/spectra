import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

/* The page of the reference host: a tool to call on the left, the view it opens beside it. */

type Rpc = { status: number; body: { result?: Record<string, unknown>; error?: { message: string } } };
type Tool = { name: string; _meta?: { ui?: { resourceUri?: string } } };

const query = new URLSearchParams(location.search);
const seat = query.get("seat") ?? "ana";
/** ?storage=off gives the view an opaque origin, where storage throws. */
const sandbox = query.get("storage") === "off" ? "allow-scripts" : "allow-scripts allow-same-origin allow-forms";
const theme = query.get("theme") === "dark" ? "dark" : "light";
/** ?as=Claude looks like Claude, by the values it hands over, whose page is a colour it doesn't name. */
const as = query.get("as") === "Claude" ? "Claude" : "Reference host";
const mode = query.get("mode") === "inline" ? "inline" : "fullscreen";
const composer = Number(query.get("composer") ?? 0);

const rpc = async (method: string, params: object = {}): Promise<Rpc> =>
  (await fetch("/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ seat, method, params }) })).json() as Promise<Rpc>;

document.body.innerHTML = `<style>
body{margin:0;overflow:hidden;background:${theme === "dark" ? (as === "Claude" ? "#191919" : "#212121") : "#ffffff"};color:${theme === "dark" ? "#fff" : "#111"};display:grid;grid-template-rows:100vh;grid-template-columns:420px 1fr;height:100vh;font:14px system-ui;color-scheme:${theme}}
aside{padding:16px;overflow:auto;border-right:1px solid #8884;display:flex;flex-direction:column;gap:8px}
textarea{height:90px;font:12px monospace}pre{white-space:pre-wrap;font-size:12px}iframe{border:0;width:100%;height:100%}</style>
<aside><b>Reference host, seat: ${seat}</b><a href="/connect?seat=${seat}">${document.body.dataset.connected === "true" ? "Connect again" : "Connect"}</a>
<select id="tool"></select><textarea id="input">{"query":"Econ IA"}</textarea><button id="run">Call the tool</button><button id="close">Close the view</button><pre id="said"></pre><pre id="log"></pre></aside><section id="stage"></section>`;
/** What a host says it looks like, by the standard's own names. */
const claudeLook = {
  "--color-background-primary": "light-dark(rgb(255, 255, 255), rgb(48, 48, 48))",
  "--color-background-secondary": "light-dark(rgb(243, 243, 243), rgb(38, 38, 38))",
  "--color-background-tertiary": "light-dark(rgb(249, 249, 249), rgb(21, 21, 21))",
  "--color-text-primary": "light-dark(rgb(21, 21, 21), rgb(249, 249, 249))",
  "--color-text-secondary": "light-dark(rgb(56, 56, 56), rgb(194, 194, 194))",
  "--color-text-tertiary": "light-dark(rgb(107, 107, 107), rgb(164, 164, 164))",
  "--color-border-primary": "light-dark(rgba(30, 30, 30, 0.4), rgba(224, 224, 224, 0.4))",
  "--color-border-secondary": "light-dark(rgba(30, 30, 30, 0.3), rgba(224, 224, 224, 0.3))",
  "--color-border-tertiary": "light-dark(rgba(30, 30, 30, 0.15), rgba(224, 224, 224, 0.15))",
};
const look =
  as === "Claude"
    ? claudeLook
    : theme === "dark"
    ? { "--color-background-primary": "#212121", "--color-background-secondary": "#2f2f2f", "--color-background-tertiary": "#3a3a3a", "--color-text-primary": "#ffffff", "--color-text-secondary": "#cdcdcd", "--color-text-tertiary": "#afafaf", "--color-border-primary": "#5a5a5a", "--color-border-secondary": "#414141", "--color-border-tertiary": "#383838" }
    : { "--color-background-primary": "#ffffff", "--color-background-secondary": "#f4f4f4", "--color-background-tertiary": "#ececec", "--color-text-primary": "#0d0d0d", "--color-text-secondary": "#5d5d5d", "--color-text-tertiary": "#6e6e6e", "--color-border-primary": "#c4c4c4", "--color-border-secondary": "#dcdcdc", "--color-border-tertiary": "#ececec" };
const by = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const log = (line: string) => (by("log").textContent = `${line}\n${by("log").textContent}`.slice(0, 4_000));

let bridge: AppBridge | null = null;
async function closeView() {
  await bridge?.teardownResource({}).catch(() => undefined);
  await bridge?.close();
  bridge = null;
  by("stage").innerHTML = "";
}

async function showView(uri: string, input: Record<string, unknown>, result: Record<string, unknown>) {
  await closeView();
  const { body } = await rpc("resources/read", { uri });
  const [content] = body.result?.contents as Array<{ text: string; _meta?: { ui?: { csp?: object } } }>;
  const { address } = (await (await fetch("/view", { method: "POST", body: JSON.stringify({ html: content!.text, csp: content!._meta?.ui?.csp }) })).json()) as { address: string };
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", sandbox);
  by("stage").append(frame);
  const context = {
    theme,
    styles: { variables: { ...look, "--font-sans": "system-ui, sans-serif" } },
    displayMode: mode,
    availableDisplayModes: ["inline", "fullscreen"],
    ...(composer ? { "openai/occludingRects": [{ top: innerHeight - composer, left: 0, width: 600, height: composer }] } : {}),
  };
  const next = new AppBridge(null, { name: as, version: "1" }, { serverTools: {}, openLinks: {}, updateModelContext: { text: {} }, message: { text: {} } } as never, { hostContext: context as never });
  bridge = next;
  next.oncalltool = (async (params: { name: string; arguments?: object }) => {
    log(`view called ${params.name}`);
    return (await rpc("tools/call", params)).body.result;
  }) as never;
  next.onopenlink = (async ({ url }: { url: string }) => (log(`open ${url}`), {})) as never;
  next.onupdatemodelcontext = (async (params: { content?: Array<{ text?: string }> }) => (log(`context: ${params.content?.[0]?.text ?? ""}`), {})) as never;
  next.onmessage = (async (params: { content?: Array<{ text?: string }> }) => (log(`message: ${params.content?.[0]?.text ?? ""}`), {})) as never;
  let filled = false;
  next.onrequestdisplaymode = (async ({ mode: asked }: { mode: string }) => {
    log(`asked for ${asked}`);
    filled = asked === "fullscreen";
    if (filled) frame.style.height = "";
    next.setHostContext({ ...context, displayMode: asked } as never);
    return { mode: asked };
  }) as never;
  next.onsizechange = (({ height }: { height?: number }) => {
    log(`height ${height}`);
    if (mode === "inline" && !filled) frame.style.height = `${height}px`;
  }) as never;
  next.oninitialized = (() => {
    void next.sendToolInput({ arguments: input });
    void next.sendToolResult(result as never);
  }) as never;
  frame.src = address;
  await next.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!));
}

const { status, body } = await rpc("tools/list");
const tools = (body.result?.tools ?? []) as Tool[];
if (!tools.length) by("said").textContent = `Not connected (${status}).`;
for (const { name } of tools) by<HTMLSelectElement>("tool").add(new Option(name));

async function run(name: string, input: Record<string, unknown>) {
  const started = performance.now();
  const answer = await rpc("tools/call", { name, arguments: input });
  const result = answer.body.result ?? { isError: true, content: [{ type: "text", text: answer.body.error?.message ?? `HTTP ${answer.status}` }] };
  by("said").textContent = `${Math.round(performance.now() - started)} ms\n${(result.content as Array<{ text?: string }>).map((part) => part.text).join("\n")}`;
  const uri = tools.find((tool) => tool.name === name)?._meta?.ui?.resourceUri;
  if (uri && !result.isError) await showView(uri, input, result);
  return result;
}
by("run").onclick = () => void run(by<HTMLSelectElement>("tool").value, JSON.parse(by<HTMLTextAreaElement>("input").value || "{}"));
by("close").onclick = () => void closeView();
Object.assign(window, { run, rpc, closeView });
if (query.get("call")) void run(query.get("call")!, JSON.parse(query.get("input") ?? "{}"));
