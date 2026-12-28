import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ASIDE_LOOSE, ASIDE_MOST, ASIDE_NAMED, ASIDE_PICTURES, ASIDE_PICTURES_ANYWAY, MATERIAL_FOLDERS, asideOf, heldBack } from "./bulk-folders";
import { KEPT_AS_IS_MEDIA_TYPES } from "../../../shared/native-formats";
import {
  CODE_EXTENSIONS, PROJECT_MARKERS, RESOURCE_EXTENSIONS, TOOL_FOLDERS, WALK_MAX_DEPTH, WALK_MAX_FILES, leftOutNote, looksLikeCodeProject, skipsFolderByName, startWalk, treatFile, walkRound,
  walkStateOf, type WalkChild, type WalkPort,
} from "./folder-walk";

const isOffice = (name: string) => /\.(docx|xlsx|pptx)$/i.test(name);

/** A drive held in memory: folder id → what it holds. */
function drive(tree: Record<string, WalkChild[]>) {
  const made: Array<{ id: string; name: string; parentNodeId: string }> = [];
  const brought: Array<{ id: string; as: string; parentNodeId: string }> = [];
  const lists: string[] = [];
  const port: WalkPort = {
    list: async (id) => {
      lists.push(id);
      return tree[id] ?? [];
    },
    isWork: (child) => isOffice(child.name),
    makeFolder: async (child, parentNodeId) => {
      made.push({ id: child.id, name: child.name, parentNodeId });
      return `node-${child.id}`;
    },
    bring: async (child, as, parentNodeId) => {
      if (child.name.startsWith("broken")) throw new Error("REMOTE_GONE");
      brought.push({ id: child.id, as, parentNodeId });
    },
  };
  return { port, made, brought, lists };
}

const file = (id: string, name = id, size?: number): WalkChild => ({ id, name, folder: false, ...(size ? { size } : {}) });
const dir = (id: string, name = id): WalkChild => ({ id, name, folder: true });
const ROUND = { ms: 60_000, files: 1_000 };

describe("what a folder brings in", () => {
  it("Office files sync, PDFs and pictures come as they are, the rest stays out", () => {
    expect(treatFile("Essay.docx", isOffice)).toBe("work");
    expect(treatFile("Notes.PDF", isOffice)).toBe("resource");
    expect(treatFile("graph.png", isOffice)).toBe("resource");
    expect(treatFile("archive.zip", isOffice)).toBe("skip");
    expect(treatFile("~$Essay.docx", isOffice)).toBe("skip");
    expect(treatFile(".DS_Store", isOffice)).toBe("skip");
  });

  it("tool folders and hidden folders are passed over by name", () => {
    for (const name of ["node_modules", ".git", "__pycache__", ".venv", "dist", "target", ".hidden"]) expect(skipsFolderByName(name)).toBe(true);
    for (const name of ["Biology", "Maths IA", "Build a robot"]) expect(skipsFolderByName(name)).toBe(false);
  });

  it("a folder that is a code project is recognised by its files", () => {
    expect(looksLikeCodeProject([file("package.json"), file("README.md")].map((entry) => ({ ...entry })))).toBe(true);
    expect(looksLikeCodeProject([dir(".git"), file("notes.docx")])).toBe(true);
    expect(looksLikeCodeProject(["a.ts", "b.ts", "c.ts", "d.ts", "e.docx", "f.pdf"].map((name) => file(name)))).toBe(true);
    expect(looksLikeCodeProject(["a.docx", "b.docx", "c.pdf", "d.py", "e.png", "f.xlsx"].map((name) => file(name)))).toBe(false);
  });
});

describe("walking a folder", () => {
  it("brings in sub-folders and their files, and makes a Library folder only where something came in", async () => {
    const { port, made, brought } = drive({
      root: [dir("bio", "Biology"), dir("empty", "Only zips"), file("plan", "Plan.docx")],
      bio: [file("cells", "Cells.pdf"), dir("ia", "IA")],
      ia: [file("draft", "Draft.docx"), file("photo", "Photo.jpg")],
      empty: [file("z", "old.zip")],
    });
    const state = startWalk("root", "node-root", "IBDP1");
    const round = await walkRound(state, port, new Set(), ROUND);
    expect(round).toEqual({ added: 4, failed: 0, more: false });
    expect(brought).toEqual([
      { id: "plan", as: "work", parentNodeId: "node-root" },
      { id: "cells", as: "resource", parentNodeId: "node-bio" },
      { id: "draft", as: "work", parentNodeId: "node-ia" },
      { id: "photo", as: "resource", parentNodeId: "node-ia" },
    ]);
    // "Only zips" held nothing Spectra takes: no empty folder for it.
    expect(made.map((folder) => folder.name)).toEqual(["Biology", "IA"]);
    expect(made[1]!.parentNodeId).toBe("node-bio");
    expect(leftOutNote(state.left)).toBe("1 file of other kinds stayed out.");
  });

  it("skips a code project inside, says so, and never lists its tool folders", async () => {
    const { port, brought, lists } = drive({
      root: [dir("app", "my-app"), dir("nm", "node_modules"), file("essay", "Essay.docx")],
      app: [file("pkg", "package.json"), file("readme", "Design.pdf"), dir("src")],
    });
    const state = startWalk("root", "node-root");
    await walkRound(state, port, new Set(), ROUND);
    expect(brought.map((entry) => entry.id)).toEqual(["essay"]);
    expect(lists).not.toContain("nm");
    expect(lists).not.toContain("src");
    expect(leftOutNote(state.left)).toBe('Skipped "my-app": it looks like a code project.');
  });

  it("a picked folder that is itself a code project brings nothing", async () => {
    const { port, brought } = drive({ root: [file("cargo", "Cargo.toml"), file("doc", "Spec.docx")] });
    const state = startWalk("root", "node-root", "spectra");
    const round = await walkRound(state, port, new Set(), ROUND);
    expect(round.added).toBe(0);
    expect(brought).toEqual([]);
    expect(leftOutNote(state.left)).toBe('Skipped "spectra": it looks like a code project.');
  });

  it("goes on over several rounds from where it stopped, and survives being stored", async () => {
    const files = Array.from({ length: 7 }, (_, index) => file(`f${index}`, `Doc ${index}.docx`));
    const { port, brought } = drive({ root: [...files, dir("sub")], sub: [file("s1", "Sub.pdf")] });
    let state = startWalk("root", "node-root");
    const rounds = [];
    for (let guard = 0; guard < 10; guard += 1) {
      const round = await walkRound(state, port, new Set(), { ms: 60_000, files: 3 });
      rounds.push(round.added);
      if (!round.more) break;
      state = walkStateOf(JSON.stringify(state))!;
    }
    expect(rounds).toEqual([3, 3, 2]);
    expect(brought.map((entry) => entry.id)).toEqual(["f0", "f1", "f2", "f3", "f4", "f5", "f6", "s1"]);
  });

  it("passes over what is already in Spectra and retries a file that failed next time", async () => {
    const { port, brought } = drive({ root: [file("a", "A.docx"), file("b", "broken.docx"), file("c", "C.docx")] });
    const state = startWalk("root", "node-root");
    const round = await walkRound(state, port, new Set(["a"]), ROUND);
    expect(round).toEqual({ added: 1, failed: 1, more: false });
    expect(brought.map((entry) => entry.id)).toEqual(["c"]);
  });

  it("stops at the file limit and says how many stayed out", async () => {
    const many = Array.from({ length: WALK_MAX_FILES + 5 }, (_, index) => file(`f${String(index).padStart(5, "0")}`, `${String(index).padStart(5, "0")}.pdf`));
    const { port, brought } = drive({ root: many, later: [file("x", "X.docx")] });
    const state = startWalk("root", "node-root");
    state.queue.push({ id: "later", depth: 1 });
    const round = await walkRound(state, port, new Set(), { ms: 600_000, files: 20_000 });
    expect(brought).toHaveLength(WALK_MAX_FILES);
    expect(round.more).toBe(false);
    expect(leftOutNote(state.left)).toBe("Stopped at 10,000 files; 5 more files stayed where they are.");
  });

  it("goes no deeper than the limit", async () => {
    const tree: Record<string, WalkChild[]> = {};
    for (let depth = 0; depth <= WALK_MAX_DEPTH + 1; depth += 1) tree[`d${depth}`] = [dir(`d${depth + 1}`), file(`f${depth}`, `F${depth}.pdf`)];
    const { port, brought } = drive(tree);
    const state = startWalk("d0", "node-d0");
    await walkRound(state, port, new Set(), ROUND);
    expect(brought).toHaveLength(WALK_MAX_DEPTH + 1);
    expect(state.left.tooDeep).toBe(1);
  });

  it("leaves a folder the person deleted in Spectra, with what is in it", async () => {
    const { port, brought } = drive({ root: [dir("gone"), file("keep", "Keep.docx")], gone: [file("lost", "Lost.docx")] });
    port.makeFolder = async () => null;
    const state = startWalk("root", "node-root");
    await walkRound(state, port, new Set(), ROUND);
    expect(brought.map((entry) => entry.id)).toEqual(["keep"]);
  });
});

describe("several files at once", () => {
  const slow = (tree: Record<string, WalkChild[]>) => {
    const held = drive(tree);
    let going = 0;
    let most = 0;
    const bring = held.port.bring;
    held.port.bring = async (child, as, parentNodeId) => {
      going += 1;
      most = Math.max(most, going);
      await new Promise((resolve) => setTimeout(resolve, child.id.endsWith("0") ? 12 : 2));
      going -= 1;
      if (child.name.startsWith("limit")) throw new Error("RATE_LIMITED:60");
      await bring(child, as, parentNodeId);
    };
    return { ...held, most: () => most };
  };

  it("brings files in side by side, makes each folder once, and brings nothing twice", async () => {
    const files = Array.from({ length: 20 }, (_, index) => file(`f${index}`, `Doc ${String(index).padStart(2, "0")}.docx`));
    const held = slow({ root: [dir("sub")], sub: [dir("deep"), ...files], deep: [file("d1", "D.pdf"), file("d2", "E.pdf")] });
    const state = startWalk("root", "node-root");
    const round = await walkRound(state, held.port, new Set(), { ...ROUND, lanes: 4 });
    expect(round).toEqual({ added: 22, failed: 0, more: false });
    expect(held.most()).toBe(4);
    expect(held.made.map((folder) => folder.id)).toEqual(["sub", "deep"]);
    expect(new Set(held.brought.map((entry) => entry.id)).size).toBe(22);
  });

  it("a round the drive stopped goes on without bringing what came in again", async () => {
    const files = Array.from({ length: 10 }, (_, index) => file(`f${index}`, index === 3 ? "limit 3.docx" : `doc ${index}.docx`)).sort((a, b) => a.name.localeCompare(b.name, "en"));
    const held = slow({ root: [...files, file("zip", "a.zip")] });
    const state = startWalk("root", "node-root");
    await expect(walkRound(state, held.port, new Set(), { ...ROUND, lanes: 4 })).rejects.toThrow("RATE_LIMITED");
    const again = walkStateOf(JSON.stringify(state))!;
    held.port.bring = async (child, as, parentNodeId) => void held.brought.push({ id: child.id, as, parentNodeId });
    await walkRound(again, held.port, new Set(), { ...ROUND, lanes: 4 });
    expect(held.brought.map((entry) => entry.id).sort()).toEqual(files.map((entry) => entry.id).sort());
    expect(again.taken).toBe(10);
    expect(again.left.other).toBe(1);
  });

  it("stores where it is while it goes, and stops when its owner says so", async () => {
    const files = Array.from({ length: 12 }, (_, index) => file(`f${index}`, `Doc ${String(index).padStart(2, "0")}.docx`));
    const held = slow({ root: files });
    const kept: string[] = [];
    const state = startWalk("root", "node-root");
    const round = await walkRound(state, held.port, new Set(), {
      ...ROUND, lanes: 3, saveEvery: 0, onProgress: async (at) => {
        kept.push(JSON.stringify(at));
        return kept.length < 6;
      },
    });
    expect(round.more).toBe(true);
    // Whatever was stored last brings in the rest and nothing twice, past what came in while it was stored.
    const stored = walkStateOf(kept.at(-1))!;
    const before = new Set(held.brought.map((entry) => entry.id));
    await walkRound(stored, held.port, before, { ...ROUND, lanes: 3 });
    expect(held.brought.map((entry) => entry.id).sort()).toEqual(files.map((entry) => entry.id).sort());
  });

  it("passes over a folder inside that is gone by the time it is opened", async () => {
    const held = drive({ root: [dir("lost"), file("keep", "Keep.docx")] });
    const list = held.port.list;
    held.port.list = async (id) => {
      if (id === "lost") throw new Error("REMOTE_GONE: The OneDrive file was deleted.");
      return list(id);
    };
    const round = await walkRound(startWalk("root", "node-root"), held.port, new Set(), { ...ROUND, lanes: 4 });
    expect(round).toEqual({ added: 1, failed: 0, more: false });
  });
});

describe("the Bridge's copy of the folder rules", () => {
  const rust = readFileSync(join(process.cwd(), "bridge", "bridge-core", "src", "folder_rules.rs"), "utf8");
  const listOf = (name: string) => {
    const start = rust.indexOf(`pub const ${name}: &[&str] = &[`);
    const body = start < 0 ? "" : rust.slice(start, rust.indexOf("];", start));
    return [...body.matchAll(/"([^"]+)"/g)].map((match) => match[1]).sort();
  };

  it("leaves out the same folders and code projects as a cloud walk", () => {
    expect(listOf("TOOL_FOLDERS")).toEqual([...TOOL_FOLDERS].sort());
    expect(listOf("PROJECT_MARKERS")).toEqual([...PROJECT_MARKERS].sort());
    expect(listOf("CODE_EXTENSIONS")).toEqual([...CODE_EXTENSIONS].sort());
  });

  it("sets the same source material aside", () => {
    const numberOf = (name: string) => Number(new RegExp(`pub const ${name}: usize = (\\d+);`).exec(rust)?.[1]);
    expect(listOf("MATERIAL_FOLDERS")).toEqual([...MATERIAL_FOLDERS].sort());
    expect({
      ASIDE_PICTURES: numberOf("ASIDE_PICTURES"),
      ASIDE_PICTURES_ANYWAY: numberOf("ASIDE_PICTURES_ANYWAY"),
      ASIDE_NAMED: numberOf("ASIDE_NAMED"),
      ASIDE_LOOSE: numberOf("ASIDE_LOOSE"),
      ASIDE_MOST: numberOf("ASIDE_MOST"),
    }).toEqual({ ASIDE_PICTURES, ASIDE_PICTURES_ANYWAY, ASIDE_NAMED, ASIDE_LOOSE, ASIDE_MOST });
  });

  it("takes the same PDFs and pictures", () => {
    expect([...RESOURCE_EXTENSIONS].sort()).toEqual(Object.keys(KEPT_AS_IS_MEDIA_TYPES).sort());
  });
});

describe("source material in a synced folder", () => {
  const comesIn = (name: string) => (isOffice(name) ? "work" : /\.(png|jpe?g|pdf)$/i.test(name) ? "resource" : "skip") as "work" | "resource" | "skip";
  const files = (...names: string[]) => names.map((name) => ({ name, folder: false }));
  const pictures = (count: number, name = (n: number) => `photo ${n}.jpg`) => Array.from({ length: count }, (_, n) => name(n));

  it("sets a folder of photos aside, and leaves a few beside the notes", () => {
    expect(asideOf("Trip", files(...pictures(30)), 0, comesIn)).toEqual({ kind: "pictures", count: 30 });
    expect(asideOf("Lab", files("Report.docx", ...pictures(4)), 0, comesIn)).toBeNull();
  });

  it("knows a saved page's pieces and machine-made names", () => {
    expect(asideOf("Cells - Wikipedia_files", files("a.png", "b.css"), 0, comesIn)).toMatchObject({ kind: "parts" });
    expect(asideOf("Export", files(...pictures(14, (n) => `${1_700_000_000_000 + n}.pdf`)), 0, comesIn)).toEqual({ kind: "numbered", count: 14 });
    expect(asideOf("Lectures", files(...pictures(14, (n) => `Lecture ${n}.pdf`)), 0, comesIn)).toBeNull();
  });

  it("stops many small folders of pictures adding up", () => {
    expect(asideOf("Set 9", files(...pictures(5)), ASIDE_LOOSE - 2, comesIn)).toEqual({ kind: "pictures", count: 5 });
    expect(asideOf("Set 1", files(...pictures(5)), 0, comesIn)).toBeNull();
  });

  it("never holds an Office file back, unless it is a web page's piece", () => {
    expect(heldBack("pictures", "Essay.docx", "work")).toBe(false);
    expect(heldBack("pictures", "Reading.pdf", "resource")).toBe(false);
    expect(heldBack("numbered", "170000.pdf", "resource")).toBe(true);
  });
});
