import { describe, expect, it, vi } from "vitest";
import { COMMAND_CATALOG } from "../../commands/ai-reach";
import { DIRECT_TOOLS, MOST_DESCRIPTION } from "../reach";
import { commandFor, commandIn, describeCommands, directSchema } from "../tools";
import { classHint, classOf, readCall, toolsFor } from "../actions";

vi.mock("@/lib/convex-server", () => ({ convexMutation: vi.fn(), convexQuery: vi.fn(), checkpointArtifactDurableContent: vi.fn() }));

const tools = toolsFor({ clerkId: "ana", assistantName: "ChatGPT", timeZone: "UTC" });
const schemaOf = (name: string) => directSchema(DIRECT_TOOLS.find((tool) => tool.name === name)!, tools.get(name)!) as { properties: Record<string, { enum?: string[] }> };
const doorOf = (id: string, args: Record<string, unknown> = {}) => {
  const { tool, args: read } = readCall(tools, "run_command", { id, args });
  return classOf(tool, read);
};

describe("what an outside assistant can call", () => {
  it("is described briefly, and every tool exists", () => {
    for (const direct of DIRECT_TOOLS) {
      expect(tools.has(direct.name), direct.name).toBe(true);
      expect(direct.description.length, direct.name).toBeLessThanOrEqual(MOST_DESCRIPTION);
      for (const named of [...(direct.without ?? []), ...Object.keys(direct.says ?? {})])
        expect(Object.keys((tools.get(direct.name)!.parameters as { properties: object }).properties), `${direct.name}.${named}`).toContain(named);
    }
  });

  it("never lets anyone name another student or account", () => {
    const named = /student|account|user|member|person|owner|email|clerk/i;
    const names = (value: unknown): string[] =>
      value && typeof value === "object"
        ? Object.entries(value).flatMap(([key, inner]) => [...(key === "properties" && inner ? Object.keys(inner) : []), ...names(inner)])
        : [];
    for (const { name } of DIRECT_TOOLS) expect(names(schemaOf(name)).filter((field) => named.test(field)), name).toEqual([]);
    for (const name of ["read_school_data", "managebac"]) expect(names(tools.get(name)!.parameters).filter((field) => named.test(field)), name).toEqual([]);
    expect(() => readCall(tools, "read_school_data", { purpose: "grades", studentId: "other" }).args).not.toThrow();
    expect(readCall(tools, "read_school_data", { purpose: "grades", studentId: "other" }).args).not.toHaveProperty("studentId");
  });

  it("offers no way to delete under a name that sounds harmless, and nothing to point at", () => {
    expect(schemaOf("works").properties.action!.enum).not.toContain("delete");
    expect(schemaOf("calendar").properties.action!.enum).not.toContain("remove_event");
    expect(schemaOf("ask_user").properties.kind!.enum).not.toContain("point");
  });
});

describe("look, change and risky", () => {
  it("sorts a command by what it does, whatever it was called through", () => {
    expect(doorOf("sharing.read", { resourceType: "artifact", resourceId: "a" })).toBe("read");
    expect(doorOf("library.organize", { action: "move", targetIds: ["a"], destinationId: "b" })).toBe("change");
    expect(doorOf("mail.write", { to: [{ address: "a@example.test" }], subject: "Hi", body: "Hi" })).toBe("change");
    expect(doorOf("mail.send", { to: [{ address: "a@example.test" }], subject: "Hi", body: "Hi" })).toBe("risky");
    expect(doorOf("sharing.public_link", { action: "create_public_link", resourceType: "artifact", resourceId: "a" })).toBe("risky");
    expect(doorOf("library.trash", { targetIds: ["a"] })).toBe("risky");
    expect(doorOf("works.manage", { action: "delete", workId: "w" })).toBe("risky");
    expect(doorOf("comments.manage", { action: "delete", artifactId: "a", commentId: "c" })).toBe("risky");
  });

  it("names the command for a call that came through the wrong tool", () => {
    expect(commandFor("works", { action: "delete" })).toMatch(/^works\./);
    expect(commandFor("calendar", { action: "remove_event" })).toBe("calendar.remove_event");
    expect(commandFor("organize_library", { action: "move" })).toBe("library.organize");
  });

  it("refuses what only the person may do, and what only moves Spectra's screen", () => {
    const own = COMMAND_CATALOG.find((command) => command.reach.kind === "user")!;
    expect(commandIn(own.id).refused).toContain("Only the user");
    expect(commandIn("tray.manage").refused).toContain("open_spectra");
    expect(commandIn("nothing.here").refused).toContain("no command");
    expect(commandIn("library.trash").command?.id).toBe("library.trash");
  });

  it("finds a command by the words people use and says what runs it", () => {
    const share = describeCommands("share this with a friend", tools, classHint);
    expect(share).toContain("sharing.change");
    expect(share).toMatch(/Run with risky/);
    // What has a tool of its own is sent there, and what isn't there says why.
    expect(describeCommands("add a picture to my document", tools, classHint)).toMatch(/work\.add_picture[^\n]*\n  Use add_picture\./);
    expect(describeCommands("create a folder", tools, classHint)).toContain("Use organize_library");
    // The words and names are those it can use here.
    expect(describeCommands("make a new space", tools, classHint)).toContain('Use organize_library with action "create_space"');
    expect(describeCommands("who can open this", tools, classHint)).not.toMatch(/read_sharing|respond_to_share/);
    expect(commandIn("agents.use").refused).toContain("isn't there");
    expect(describeCommands("zzzz", tools, classHint)).toContain("Nothing in Spectra matches");
  });
});
