import { describe, expect, it } from "vitest";
import { MemoryBackend } from "../memory-backend";
import { buildHarnessTools, createSession } from "../tools";
import { closedAreas, permissionDecision, readPermissionPrefs } from "../permissions";
import { permissionAreaForTool } from "../../../commands/ai-reach";

describe("a row turned off", () => {
  const areas = ["library", "calendar", "mail", "connections", "desktop"];
  const off = readPermissionPrefs({ permissionRows: areas.map((row) => ({ row, answer: "off" })) });

  it("refuses every tool that reads there before it runs", () => {
    const tools = buildHarnessTools(createSession({ backend: new MemoryBackend(), prompt: "" }));
    const open = tools.filter((tool) => tool.effect === "read" && permissionDecision("read", undefined, off, permissionAreaForTool(tool.name, {})) === "allow").map((tool) => tool.name);
    // What is not the person's own things, or was given in this very conversation. Search leaves closed places out by itself.
    expect(open.sort()).toMatchInlineSnapshot(`
      [
        "ask_user",
        "computer_ask",
        "describe_app",
        "find_commands",
        "load_skill",
        "open_in_spectra",
        "read_memory",
        "read_syllabus",
        "read_thread",
        "show_widget",
        "tray",
        "update_todos",
        "web_search",
      ]
    `);
  });

  it("has a row for every tool that changes something", () => {
    const every = new Proxy(new MemoryBackend(), { get: (own, key) => Reflect.get(own, key) ?? (key === "then" ? undefined : async () => null) });
    const tools = buildHarnessTools(createSession({ backend: every, prompt: "" }));
    const rowless = tools.filter((tool) => tool.effect === "write" && !tool.category && !permissionAreaForTool(tool.name, {})).map((tool) => tool.name);
    expect(tools.map((tool) => tool.name)).toContain("add_picture");
    // A tool here is never asked about, on Careful either.
    expect(rowless.sort()).toMatchInlineSnapshot(`
      [
        "open_code",
        "undo_previous_run",
        "update_memory",
      ]
    `);
  });

  it("holds for a file made of an artifact, and for a copy in their own drive", () => {
    const careful = readPermissionPrefs({ permissionProfile: "careful" });
    const area = (format: string) => permissionAreaForTool("export_artifact", { ids: ["w"], format });
    expect(permissionDecision("read", undefined, off, area("pdf"))).toBe("deny");
    expect(permissionDecision("write", undefined, careful, area("google"))).toBe("ask");
  });

  it("never asks before it shows an artifact in its own reply", () => {
    const show = buildHarnessTools(createSession({ backend: new MemoryBackend(), prompt: "" })).find((tool) => tool.name === "show_work")!;
    const careful = readPermissionPrefs({ permissionProfile: "careful" });
    expect(permissionDecision(show.effect as "read", undefined, careful, permissionAreaForTool("show_work", {}))).toBe("allow");
    expect(permissionDecision(show.effect as "read", undefined, off, permissionAreaForTool("show_work", {}))).toBe("deny");
  });

  it("leaves closed places out of search", async () => {
    const backend = new MemoryBackend();
    const seen: unknown[] = [];
    backend.search = async (request) => { seen.push(request.kinds); return { hits: [] } as never; };
    const search = buildHarnessTools(createSession({ backend, prompt: "", closed: closedAreas(off) })).find((tool) => tool.name === "search")!;
    const ctx = { signal: new AbortController().signal, runId: "run", toolCallId: "call" } as never;
    await search.execute({ query: "x" } as never, ctx);
    expect(seen).toEqual([["thread"]]);
    expect((await search.execute({ query: "x", in: ["work"] } as never, ctx)).ok).toBe(false);
    expect(seen).toHaveLength(1);
  });
});
