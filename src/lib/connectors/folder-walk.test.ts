import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
    const round = await walkRound(state, port, new Set(), { ms: 60_000, files: 10_000 });
    expect(brought).toHaveLength(WALK_MAX_FILES);
    expect(round.more).toBe(false);
    expect(leftOutNote(state.left)).toBe("Stopped at 2,000 files; 5 more files stayed where they are.");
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

  it("takes the same PDFs and pictures", () => {
    expect([...RESOURCE_EXTENSIONS].sort()).toEqual(Object.keys(KEPT_AS_IS_MEDIA_TYPES).sort());
  });
});
