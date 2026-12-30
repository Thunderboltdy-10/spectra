import { describe, expect, it } from "vitest";
import { ConvexHarnessBackend } from "@/app/api/spectra/run/harness/convex-backend";
import { MemoryBackend } from "../memory-backend";
import { buildHarnessTools, createSession } from "../tools";
import type { HarnessBackend } from "../backend";

/*
 * What a schedule's run has in its hands (docs/product/SCHEDULES.md): enough to
 * read, search and make. Nothing that sends, shares, deletes, asks somebody or
 * reaches a computer.
 */

const signal = new AbortController().signal;
const toolsOf = (schedule?: { mail: boolean }) => {
  const backend = Object.assign(new MemoryBackend(), { readMail: async () => "", helpers: { read: async () => [], ask: async () => ({ name: "", joined: false }), stop: async () => "missing" } }) as unknown as HarnessBackend;
  return buildHarnessTools(createSession({ backend, prompt: "go", agents: [{ id: "a", title: "A" }], ...(schedule ? { schedule } : {}) }));
};
const names = (schedule?: { mail: boolean }) => toolsOf(schedule).map((tool) => tool.name);

describe("a schedule's tools", () => {
  it("read and make, and nothing else is offered or reachable by another name", () => {
    const offered = names({ mail: false });
    for (const name of ["read_artifact", "search", "web_search", "read_calendar", "read_mail", "read_school_data", "create_artifact", "edit_artifact"]) expect(offered).toContain(name);
    const everyday = names();
    const left = everyday.filter((name) => !offered.includes(name));
    for (const name of ["run_command", "find_commands", "share", "move_to_trash", "mail", "calendar", "devices", "organize_library", "ask_user", "propose", "works", "change_settings", "helpers", "update_memory"]) expect(left).toContain(name);
    // A tool added later has to be let in on purpose.
    expect(offered.length).toBeLessThanOrEqual(19);
  });

  it("reads a code project through GitHub, and can't change one", () => {
    const backend = Object.assign(new MemoryBackend(), { code: {} }) as unknown as HarnessBackend;
    const offered = (schedule?: { mail: boolean }) => buildHarnessTools(createSession({ backend, prompt: "go", ...(schedule ? { schedule } : {}) })).map((tool) => tool.name);
    const code = offered().filter((name) => !names().includes(name));
    expect(code.length).toBeGreaterThan(0);
    expect(offered({ mail: false })).toContain("read_code_project");
    for (const name of code) if (name !== "read_code_project") expect(offered({ mail: false })).not.toContain(name);
  });

  it("puts email in order only when that was asked, and never sends", () => {
    const mail = toolsOf({ mail: true }).find((tool) => tool.name === "mail")!;
    const letter = { to: [{ address: "a@example.test" }], subject: "Hi", body: "Hi" };
    expect(() => mail.parse!({ action: "send", ...letter })).toThrow("never sends");
    expect(mail.parse!({ action: "draft", ...letter })).toMatchObject({ action: "draft" });
    expect(mail.parse!({ action: "organize", ids: ["m1"], change: "archive" })).toMatchObject({ change: "archive" });
  });

  it("is refused again on the server, whatever the model calls", async () => {
    const backend = (mail: boolean, made: string[] = []) => new ConvexHarnessBackend({ actorClerkId: "u", runId: "r", executionId: "e", prompt: "", timeZone: "UTC", schedule: { mail, made } });
    for (const command of ["send_email", "change_sharing", "delete_library_items", "control_device", "propose", "change_spectra_settings"])
      expect(await backend(true).runCommand({ command, args: {}, toolCallId: "c", approved: true }, signal)).toMatchObject({ ok: false, content: expect.stringContaining("never sends, shares or deletes") });
    expect(await backend(false).runCommand({ command: "organize_mail", args: { ids: ["x"], change: "archive" }, toolCallId: "c", approved: true }, signal)).toMatchObject({ ok: false });
  });

  it("changes only what its schedule made", async () => {
    const backend = new ConvexHarnessBackend({ actorClerkId: "u", runId: "r", executionId: "e", prompt: "", timeZone: "UTC", schedule: { mail: false, made: ["mine"] } });
    const left = (id: string) => (backend as unknown as { leftAlone(id: string): Promise<string | null> }).leftAlone(id);
    expect(await left("essay")).toMatch(/only what it made itself/);
    expect(await left("mine")).toBeNull();
  });
});

describe("the schedules tool", () => {
  const now = Date.UTC(2027, 0, 4, 12);
  const setup = () => {
    const rows = [{ id: "s1", name: "Plan my week", words: "Plan my week.", when: { every: "week", days: [6], time: "17:00" }, state: "on", nextAt: Date.UTC(2027, 0, 10, 17), lastAt: Date.UTC(2027, 0, 3, 17), lastEnd: "done", fresh: true, running: false, results: [{ at: Date.UTC(2027, 0, 3, 17), content: "Monday is tight." }] }];
    const sent: Array<Record<string, unknown>> = [];
    const backend = Object.assign(new MemoryBackend(), {
      timeZone: "UTC", schedules: async (id?: string) => (id ? rows : rows.map(({ results: _results, ...row }) => row)),
      runCommand: async (request: Record<string, unknown>) => { sent.push(request); return { ok: true, content: "{}" }; },
    }) as unknown as HarnessBackend;
    const tool = buildHarnessTools(createSession({ backend, prompt: "go", now: () => now })).find((each) => each.name === "schedules")!;
    const call = async (raw: Record<string, unknown>) => tool.execute(tool.parse!(raw), { toolCallId: "c", signal } as never);
    return { call, sent, tool };
  };

  it("lists them as a person reads them, and one with its results", async () => {
    const { call } = setup();
    expect((await call({ action: "list" })).content).toBe("- [s1] Plan my week: Every Sunday at 17:00 (next Sunday at 17:00; last ran yesterday at 17:00). Does: Plan my week.");
    expect((await call({ action: "list", id: "s1" })).content).toContain("Monday is tight.");
  });

  it("makes one on their clock, and refuses a time that says nothing or has gone", async () => {
    const { call, sent, tool } = setup();
    await call({ action: "make", words: "Sort my email", when: { every: "week", days: ["Monday", "friday"], time: "08:00" } });
    expect(sent).toMatchObject([{ command: "manage_schedule", args: { action: "make", words: "Sort my email", when: { every: "week", days: [0, 4], time: "08:00" }, timezone: "UTC" } }]);
    for (const when of [undefined, { every: "week", days: ["someday"], time: "08:00" }, { every: "hours", hours: 1, time: "08:00" }, { every: "once", day: "2027-01-04", time: "11:00" }])
      expect(() => tool.parse!({ action: "make", words: "x", when })).toThrow();
    expect(() => tool.parse!({ action: "delete" })).toThrow("from action list");
  });
});
