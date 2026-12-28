import { describe, expect, it, vi } from "vitest";
import { isKeyFile } from "../../model";
import { backUpProject, backupDue, bringBack } from "../backup";
import type { CodeProject } from "../protocol";

const project = { id: "p", name: "proj", library: "a", backup: { at: 1_000, files: 1, large: [] } } as unknown as CodeProject;
const HOUR = 60 * 60_000;

describe("a project's backup", () => {
  it("is due only where the person turned it on", () => {
    expect(backupDue(project, 24, 1_000 + 24 * HOUR)).toBe(true);
    expect(backupDue(project, 24, 23 * HOUR)).toBe(false);
    expect(backupDue({ ...project, backup: null }, 24, 99 * HOUR)).toBe(false);
    expect(backupDue({ ...project, backup: { at: null, files: 0, large: [] } }, 24, 99 * HOUR)).toBe(true);
  });

  const server = () => ({ uploadUrl: vi.fn(async () => "https://put"), record: vi.fn(async () => undefined) });
  const packs = [
    { is: "pack", pack: btoa("one"), begins: true, ends: false, files: 2, large: [] },
    { is: "pack", pack: btoa("two!"), begins: false, ends: true, files: 2, large: [] },
  ];

  it("sends every pack in order, and only then calls it done", async () => {
    const asked: string[] = [];
    const left = [...packs];
    const ask = vi.fn(async (what: string) => (asked.push(what), what === "pack" ? left.shift() : {}));
    const to = server();
    const send = vi.fn(async () => new Response(JSON.stringify({ storageId: "s" })));
    expect(await backUpProject("p", to, ask as never, send as never)).toBe("saved");
    expect(asked).toEqual(["pack", "pack", "packed"]);
    expect(to.record.mock.calls.map(([row]: unknown[]) => row)).toMatchObject([{ storageId: "s", bytes: 3, begins: true, ends: false }, { bytes: 4, begins: false, ends: true }]);
  });

  it("isn’t called done when a pack didn’t arrive, and sends nothing when nothing changed", async () => {
    const asked: string[] = [];
    const ask = vi.fn(async (what: string) => (asked.push(what), packs[0]));
    const to = server();
    await expect(backUpProject("p", to, ask as never, (async () => new Response("", { status: 500 })) as never)).rejects.toThrow("didn’t finish");
    expect(asked).toEqual(["pack"]);
    expect(to.record).not.toHaveBeenCalled();
    expect(await backUpProject("p", to, (async () => ({ is: "same" })) as never)).toBe("same");
    expect(to.uploadUrl).toHaveBeenCalledTimes(1);
  });

  it("comes back in the order it was made, and not at all when no place is picked", async () => {
    const given: unknown[] = [];
    const ask = async (what: string, body: { pack?: string }) => {
      if (what === "bring-pack") given.push(atob(body.pack!));
      return what === "bring-back" ? { id: "b" } : { project };
    };
    const backup = { at: 1, files: 2, computerName: null, packs: ["one", "two"] };
    const get = async (url: string) => new Response(url);
    expect(await bringBack("proj", backup, ask as never, get as never)).toBe(project);
    expect(given).toEqual(["one", "two"]);
    expect(await bringBack("proj", backup, (async () => ({ id: null })) as never, get as never)).toBeNull();
    await expect(bringBack("proj", { ...backup, packs: [null] }, ask as never, get as never)).rejects.toThrow("downloaded");
  });
});

describe("files with passwords", () => {
  it("are told from code about them", () => {
    for (const path of [".env", "api/.env.local", ".netrc", ".git-credentials", ".envrc", "credentials", "credentials.json", "a/id_rsa", "x.pem"]) expect(isKeyFile(path), path).toBe(true);
    for (const path of [".env.example", "src/credentials.ts", "credentials.test.tsx", "keyboard.ts", "README.md"]) expect(isKeyFile(path), path).toBe(false);
  });
});
