import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { APP_PAGES } from "../../app-map";
import type { HarnessBackend } from "../../ai/harness/backend";
import { MemoryBackend } from "../../ai/harness/memory-backend";
import { buildHarnessTools, createSession } from "../../ai/harness/tools";
import { runOnlyTools } from "../../ai/harness/tools/commands";
import { COMMAND_CATALOG } from "../../commands/ai-reach";
import { classHint, toolsFor } from "../actions";
import { serveMcp } from "../mcp";
import { CARDS, heldPage, PAGES, TOOLS, type PageReach } from "../reach";
import { MOST_DESCRIPTION } from "../reach";

/*
 * Everything Spectra has is there for ChatGPT and Claude in a way somebody
 * decided (reach.ts), and docs/MCP.md says how. Something new without a
 * decision fails here, and so does a list that is out of date:
 *
 *   npm run docs:assistants    rewrites it
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/convex-server", () => ({ convexMutation: vi.fn(), convexQuery: vi.fn(), checkpointArtifactDurableContent: vi.fn() }));
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const readFile = ((file: string, ...rest: []) => (String(file).endsWith("manifest.json") ? Promise.resolve(JSON.stringify({ version: "1", script: "a.js", style: "a.css" })) : real.readFile(file, ...rest))) as typeof real.readFile;
  return { ...real, readFile, default: { ...real, readFile } };
});

/** A backend that can do everything any part of Spectra can: an ability it lacks answers as if it were there. */
const able = new Proxy(new MemoryBackend(), { get: (backend, key) => (key in backend ? Reflect.get(backend, key) : async () => { throw new Error("not used"); }) }) as unknown as HarnessBackend;
const everyTool = () => {
  const agents = [{ id: "memory", title: "Memory" }];
  const kinds = [{}, { passport: { app: "chatgpt" } }, { helper: { name: "Sources" } }] as object[];
  const sessions = kinds.map((kind) => createSession({ backend: able, prompt: "", agents, ...kind }));
  return new Set([...sessions.flatMap(buildHarnessTools), ...sessions.flatMap(runOnlyTools)].map(({ name }) => name));
};

vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://live.example");

type Listed = { name: string; title: string; description: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean }; inputSchema: object; _meta?: { ui?: { visibility?: string[] } } };
async function listed(assistantName: string, scopes: string[]): Promise<Listed[]> {
  const caller = { grantId: "g", clerkId: "ana", assistantName, scopes, origin: "https://one.example", timeZone: "UTC", setUp: "over" as const };
  const answer = await serveMcp(new Request("https://one.example/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) }), caller);
  const body = (await answer.text()).replace(/^[\s\S]*?data: /, "");
  return (JSON.parse(body) as { result: { tools: Listed[] } }).result.tools;
}
const READ = ["work.read"];
const WRITE = ["work.read", "work.write"];
const forModel = (tools: Listed[]) => tools.filter((tool) => !(tool._meta?.ui?.visibility?.length === 1));

describe("everything Spectra has", () => {
  it("is decided for an outside assistant, tool by tool", () => {
    const has = everyTool();
    const commandTools = COMMAND_CATALOG.flatMap(({ reach }) => (reach.kind === "tool" ? [reach.tool] : []));
    expect([...new Set([...has, ...commandTools])].filter((name) => !(name in TOOLS)), "say in assistants/reach.ts how ChatGPT and Claude get these").toEqual([]);
    expect(Object.keys(TOOLS).filter((name) => !has.has(name)), "these are gone from Spectra").toEqual([]);
  });

  it("is really there in the way that was decided", async () => {
    const names = new Set((await listed("ChatGPT", WRITE)).map(({ name }) => name));
    const here = toolsFor({ clerkId: "ana", assistantName: "ChatGPT", timeZone: "UTC" });
    for (const [name, reach] of Object.entries(TOOLS)) {
      if (reach.how === "tool") expect(names.has(name) && here.has(name), name).toBe(true);
      if (reach.how === "own") expect(names.has(reach.tool), name).toBe(true);
      if (reach.how === "none") expect(names.has(name), name).toBe(false);
      if (reach.how === "commands") {
        expect(names.has(name), name).toBe(false);
        expect(here.has(name), `look can't say how ${name} is run`).toBe(true);
        expect(COMMAND_CATALOG.some((command) => command.reach.kind === "tool" && command.reach.tool === name), `${name} has no command to be found by`).toBe(true);
      }
    }
  });

  it("has every page decided, and draws the ones it holds", () => {
    const signedIn = APP_PAGES.filter(({ audience }) => audience !== "public");
    expect(signedIn.map(({ id }) => id).filter((id) => !(id in PAGES)), "say in assistants/reach.ts whether the view draws these").toEqual([]);
    expect(Object.keys(PAGES).filter((id) => !signedIn.some((page) => page.id === id)), "these pages are gone").toEqual([]);
    for (const page of signedIn) {
      const held = PAGES[page.id as keyof typeof PAGES].how === "view";
      for (const route of [page.route, ...(page.aliases ?? [])]) expect(heldPage(route.replace(/\[[^\]]+\]/g, "x")) !== null, route).toBe(held);
    }
    for (const outside of ["/landing", "/legal/privacy", "/sign-in", "/api/health", "/dev/life"]) expect(heldPage(outside), outside).toBeNull();
  });
});

describe("the list a host reads", () => {
  it("only reads for a connection that only reads", async () => {
    for (const tool of await listed("ChatGPT", READ)) expect(tool.annotations.readOnlyHint, tool.name).toBe(true);
    const files = (await listed("ChatGPT", READ)).find(({ name }) => name === "export_artifact")!;
    expect(JSON.stringify(files.inputSchema)).not.toMatch(/"google"|"onedrive"/);
  });

  it("speaks of spaces, and is short enough to read in every chat", async () => {
    for (const name of ["ChatGPT", "Claude"]) {
      const tools = forModel(await listed(name, WRITE));
      for (const { name: tool, description } of tools) {
        expect(description, tool).not.toMatch(/workspace/i);
        // create_artifact and propose say more: when to use them is most of what they are.
        expect(description.length, tool).toBeLessThanOrEqual(tool === "propose" ? 1_600 : tool === "create_artifact" ? 1_000 : MOST_DESCRIPTION);
      }
      const size = tools.reduce((sum, { name: tool, description, inputSchema }) => sum + JSON.stringify({ name: tool, description, inputSchema }).length, 0);
      expect(size, name).toBeLessThan(44_000);
    }
  });
});

/* ------------------------------------------------------------ docs/MCP.md */

const DOC = path.resolve(__dirname, "../../../../../docs/MCP.md");
const START = "<!-- generated:assistants (npm run docs:assistants) -->";
const END = "<!-- /generated:assistants -->";

const line = (text: string) => text.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();
const firstSentence = (text: string) => line(/^[\s\S]*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text);
const code = (names: string[]) => names.map((name) => `\`${name}\``).join(", ");

async function list() {
  const [all, claude, reading] = await Promise.all([listed("ChatGPT", WRITE), listed("Claude", WRITE), listed("ChatGPT", READ)]);
  const has = (tools: Listed[], name: string) => tools.some((tool) => tool.name === name);
  const direct = all.map((tool) => {
    const notes = [has(claude, tool.name) ? "" : "ChatGPT only", tool._meta?.ui?.visibility?.length === 1 ? "for the app, not the assistant" : ""].filter(Boolean).join(", ");
    return `| \`${tool.name}\` | ${tool.annotations.destructiveHint ? "Risky" : tool.annotations.readOnlyHint ? "Read" : has(reading, tool.name) ? "By call" : "Change"} | ${firstSentence(tool.description)}${notes ? ` (${notes})` : ""} |`;
  });
  const elsewhere = Object.entries(TOOLS).flatMap(([name, reach]) => (reach.how === "own" && reach.tool !== name ? [`| \`${name}\` | \`${reach.tool}\` |`] : reach.how === "none" ? [`| \`${name}\` | Not there. ${line(reach.why)} |`] : []));
  const tools = toolsFor({ clerkId: "ana", assistantName: "ChatGPT", timeZone: "UTC" });
  const doors: Record<string, string[]> = { look: [], change: [], risky: [], "by what is asked": [] };
  for (const { id, reach } of COMMAND_CATALOG) {
    if (reach.kind !== "tool" || TOOLS[reach.tool]?.how !== "commands" || !tools.has(reach.tool)) continue;
    const { effect } = tools.get(reach.tool)!;
    const door = classHint(tools.get(reach.tool)!, { ...reach.example, ...reach.fixed });
    doors[typeof effect === "function" && !reach.fixed ? "by what is asked" : door === "read" ? "look" : door]!.push(id);
  }
  const theirs = COMMAND_CATALOG.flatMap(({ id, reach }) => (reach.kind === "user" ? [id] : []));
  const pages = Object.entries(PAGES as Record<string, PageReach>).map(([id, page]) => {
    const { title, route } = APP_PAGES.find((each) => each.id === id)!;
    return `| ${title} (\`${route}\`) | ${page.how === "view" ? `In the view${page.name ? `, and \`open_spectra\` opens it as \`${page.name}\`` : ""}` : `In the browser. ${line(page.why)}`} |`;
  });
  return [
    "**Tools a host is given**", "", "| Tool | Class | Does |", "| --- | --- | --- |", ...direct, "",
    "**Tools of Spectra's own AI that go another way**", "", "| Tool | From ChatGPT and Claude |", "| --- | --- |", ...elsewhere, "",
    "**Commands**", "", "| Run through | Commands |", "| --- | --- |", ...Object.entries(doors).filter(([, ids]) => ids.length).map(([door, ids]) => `| ${door in { look: 1, change: 1, risky: 1 } ? `\`${door}\`` : "The one its action needs"} | ${code(ids)} |`), `| Only the person, in Spectra | ${code(theirs)} |`, "",
    "**Pages**", "", "| Page | Opens |", "| --- | --- |", ...pages, "| Any public page | In the browser: whoever is here has an account |", "",
    "**What is drawn**", "", "| View | Where | Shows |", "| --- | --- | --- |", ...Object.entries(CARDS).map(([view, { where, what }]) => `| \`${view}\` | ${where[0]!.toUpperCase()}${where.slice(1)} | ${what} |`),
  ].join("\n");
}

it("is the list in docs/MCP.md", async () => {
  const raw = fs.readFileSync(DOC, "utf8");
  const doc = raw.replace(/\r\n/g, "\n");
  const start = doc.indexOf(START);
  const end = doc.indexOf(END);
  expect(start, `docs/MCP.md needs the ${START} marker`).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const fresh = `${START}\n\n${await list()}\n\n`;
  if (import.meta.env.MODE === "update") {
    const next = doc.slice(0, start) + fresh + doc.slice(end);
    if (next !== doc) fs.writeFileSync(DOC, raw.includes("\r\n") ? next.replace(/\n/g, "\r\n") : next);
    return;
  }
  expect(doc.slice(start, end), "The list in docs/MCP.md is stale: run npm run docs:assistants").toBe(fresh);
});
