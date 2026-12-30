import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MemoryBackend } from "../memory-backend";
import { permissionOf } from "../permissions";
import { buildHarnessTools, createSession } from "../tools";
import type { HarnessBackend } from "../backend";

/*
 * docs/ai/HARNESS.md's tool table is generated from the tool registry (07,
 * "HARNESS.md, corrected"). This test fails when the table is stale:
 *
 *   npm run docs:harness-tools    rewrites it
 *   npm run check:harness-doc     checks it
 */

const DOC = path.resolve(__dirname, "../../../../../../docs/ai/HARNESS.md");
const START = "<!-- generated:tools (npm run docs:harness-tools) -->";
const END = "<!-- /generated:tools -->";

/** A backend offering every optional ability, so the table lists every tool. */
function everyAbility(): HarnessBackend {
  const stub = async () => {
    throw new Error("not used");
  };
  return Object.assign(new MemoryBackend(), {
    viewBoard: stub,
    readAttachment: stub,
    device: stub,
    handOff: stub,
    bringConversation: stub,
    bringPicture: stub,
    helpers: stub,
    models: stub,
  }) as unknown as HarnessBackend;
}

const CLASS_WORD = { read: "Read", change: "Change", outward: "Outward", remove: "Remove" } as const;

function firstSentence(text: string) {
  const flat = text.replace(/\s+/g, " ").trim();
  const end = flat.search(/[.!?](\s|$)/);
  return (end < 0 ? flat : flat.slice(0, end + 1)).replace(/\|/g, "\\|");
}

function toolTable(): string {
  // A run that reads a passport has a tool of its own, and not the chat's.
  const offered = [{}, { passport: { app: "chatgpt" } }].flatMap((kind) =>
    buildHarnessTools(createSession({ backend: everyAbility(), prompt: "", agents: [{ id: "memory", title: "Memory" }], ...kind })),
  );
  const rows = [...new Map(offered.map((tool) => [tool.name, tool])).values()].filter((tool) => !tool.hidden).map((tool) => {
    const permission =
      typeof tool.effect === "function" || tool.category
        ? "By call"
        : CLASS_WORD[permissionOf(tool.effect, undefined).class as keyof typeof CLASS_WORD];
    return `| \`${tool.name}\` | ${permission} | ${firstSentence(tool.description)} |`;
  });
  return ["| Tool | Class | Does |", "| --- | --- | --- |", ...rows].join("\n");
}

describe("HARNESS.md", () => {
  it("lists the tools the registry has", () => {
    // Line endings follow the checkout (core.autocrlf); compare and write in LF.
    const doc = fs.readFileSync(DOC, "utf8").replace(/\r\n/g, "\n");
    const start = doc.indexOf(START);
    const end = doc.indexOf(END);
    expect(start, `HARNESS.md needs the ${START} marker`).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const fresh = `${START}\n\n${toolTable()}\n\n`;
    const current = doc.slice(start, end);
    if (import.meta.env.MODE === "update") {
      if (current !== fresh) fs.writeFileSync(DOC, doc.slice(0, start) + fresh + doc.slice(end));
      return;
    }
    expect(current, "HARNESS.md's tool table is stale: run npm run docs:harness-tools").toBe(fresh);
  });
});
