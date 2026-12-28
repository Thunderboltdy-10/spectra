import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/*
 * The Notion page-tree import (02-sync.md, synced folders): a page with
 * subpages becomes a folder, a subpage with its own subpages a folder holding
 * itself and them, and a page already linked never comes in twice.
 */

const mocks = vi.hoisted(() => ({
  convexMutation: vi.fn(),
  convexQuery: vi.fn(),
  client: { page: vi.fn(), children: vi.fn() },
}));
vi.mock("@/lib/convex-server", () => ({ convexMutation: mocks.convexMutation, convexQuery: mocks.convexQuery }));
vi.mock("@/lib/connectors/notion/owned", () => ({
  ownNotionConnection: async () => ({ connection: { _id: "conn1" }, client: mocks.client }),
}));
vi.mock("@/lib/connectors/notion/write", () => ({ readRegions: async () => [] }));
vi.mock("@/lib/connectors/notion/sync", () => ({
  mediaUrl: () => () => "",
  remoteError: (error: unknown) => { throw error; },
  seedNotionLink: async () => undefined,
}));
vi.mock("@/lib/connectors/link-guard", () => ({
  alreadyLinked: () => false,
  discardWork: async () => undefined,
  existingLink: async () => null,
  priorLink: async () => ({ reuse: null }),
  unlink: async () => undefined,
}));
import { POST } from "./route";

const id = (n: number) => n.toString(16).padStart(32, "0");
/** Biology › (Cells › Organelles), Genetics. */
const TREE: Record<string, { title: string; kids: number[] }> = {
  [id(1)]: { title: "Biology", kids: [2, 4] },
  [id(2)]: { title: "Cells", kids: [3] },
  [id(3)]: { title: "Organelles", kids: [] },
  [id(4)]: { title: "Genetics", kids: [] },
};

function post(body: Record<string, unknown>) {
  return POST(new NextRequest("https://example.test/api/spectra/connectors/notion/link", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ connectionId: "conn1", ...body }),
  }));
}

let created: { title: string; parent: string }[];
let linked: Set<string>;
/** Pages linked as part of the synced folder. */
let links: string[];

beforeEach(() => {
  vi.clearAllMocks();
  created = [];
  linked = new Set();
  links = [];
  let works = 0;
  let folders = 0;
  mocks.client.page.mockImplementation(async (pageId: string) => ({
    object: "page", id: pageId, last_edited_time: "2026-11-01T00:00:00.000Z",
    properties: { title: { type: "title", title: [{ plain_text: TREE[pageId]?.title ?? "?" }] } },
  }));
  mocks.client.children.mockImplementation(async (pageId: string) =>
    (TREE[pageId]?.kids ?? []).map((kid) => ({ object: "block", id: id(kid), type: "child_page", child_page: { title: TREE[id(kid)]!.title } })));
  mocks.convexQuery.mockImplementation(async () => ({ linkedText: [...linked].join("\n") }));
  mocks.convexMutation.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === "sourceMounts:begin") return { sourceMountId: "mount1", rootNodeId: "nodeRoot0", reused: false };
    if (name === "sourceMounts:folderFor") return { nodeId: `node${String(args.title)}`.replace(/\s/g, "").padEnd(8, "0") };
    if (name === "orgTree:createFolder") return { nodeId: `copyfolder${(folders += 1)}` };
    if (name === "spectraArtifacts:create") {
      created.push({ title: String(args.title), parent: String(args.parentNodeId) });
      return { artifactId: `work${(works += 1)}` };
    }
    if (name === "cloudConnections:link") {
      linked.add(String(args.externalId));
      if (args.sourceMountId) links.push(String(args.externalId));
      return `binding${works}`;
    }
    return null;
  });
});

describe("a Notion page tree", () => {
  it("comes in as folders: the top page and its subpages, a subpage with subpages as its own folder", async () => {
    const reply = await (await post({ mode: "tree", pageId: id(1) })).json();
    expect(reply).toMatchObject({ ok: true, folderNodeId: "nodeRoot0", sourceMountId: "mount1", added: 4, folders: 1, next: null });
    // Sister pages come in together, so their order isn't fixed; a page is always in before those inside it.
    expect(created[0]).toEqual({ title: "Biology", parent: "nodeRoot0" });
    expect(new Set(created.slice(1).map((page) => `${page.title} in ${page.parent}`)))
      .toEqual(new Set(["Cells in nodeCells", "Genetics in nodeRoot0", "Organelles in nodeCells"]));
    expect([...links].sort()).toEqual([id(1), id(2), id(3), id(4)].sort());
    expect(mocks.convexMutation).toHaveBeenCalledWith("sourceMounts:finishScan", expect.objectContaining({ sourceMountId: "mount1" }));
  });

  it("brings in only what's new when walked again", async () => {
    await post({ mode: "tree", pageId: id(1) });
    TREE[id(4)]!.kids = [5];
    TREE[id(5)] = { title: "Mendel", kids: [] };
    created = [];
    const reply = await (await post({ mode: "tree", pageId: id(1), scan: true })).json();
    expect(reply).toMatchObject({ added: 1 });
    // Genetics now has a subpage: a folder for it, and the new page inside.
    expect(created).toEqual([{ title: "Mendel", parent: "nodeGenetics" }]);
    TREE[id(4)]!.kids = [];
    delete TREE[id(5)];
  });

  it("a page without subpages is just a page", async () => {
    const reply = await (await post({ mode: "tree", pageId: id(3), parentNodeId: "nodeHere00" })).json();
    expect(reply).toMatchObject({ added: 1, folderNodeId: null, next: null });
    expect(created).toEqual([{ title: "Organelles", parent: "nodeHere00" }]);
    expect(mocks.convexMutation).not.toHaveBeenCalledWith("sourceMounts:begin", expect.anything());
    expect(links).toEqual([]);
  });

  it("goes on from where the last request stopped", async () => {
    const queue = [{ pageId: id(4), title: "Genetics", container: id(1), nodeId: "nodeRoot0", root: false }];
    const reply = await (await post({ mode: "tree", pageId: id(1), sourceMountId: "mount1", rootNodeId: "nodeRoot0", queue })).json();
    expect(reply).toMatchObject({ added: 1, next: null });
    expect(created).toEqual([{ title: "Genetics", parent: "nodeRoot0" }]);
  });

  it("goes on without a page that was deleted meanwhile", async () => {
    const read = mocks.client.children.getMockImplementation()!;
    mocks.client.children.mockImplementation(async (pageId: string) => {
      if (pageId === id(2)) throw new Error("REMOTE_GONE: The Notion page was deleted.");
      return read(pageId);
    });
    const reply = await (await post({ mode: "tree", pageId: id(1) })).json();
    expect(reply).toMatchObject({ ok: true, added: 2, skipped: 1, next: null });
    expect(created.map((page) => page.title)).toEqual(["Biology", "Genetics"]);
  });

  it("keeps what came in when Notion says to wait, and makes no folder or page twice", async () => {
    let refused = false;
    const read = mocks.client.page.getMockImplementation()!;
    mocks.client.page.mockImplementation(async (pageId: string) => {
      if (pageId === id(2) && refused) throw new Error("RATE_LIMITED:30");
      return read(pageId);
    });
    refused = true;
    const first = await (await post({ mode: "tree", pageId: id(1), copy: true })).json();
    expect(first).toMatchObject({ ok: true, added: 2, folders: 1, skipped: 0 });
    expect(first.next.map((item: { title: string }) => item.title)).toEqual(["Cells"]);
    expect(mocks.convexMutation).not.toHaveBeenCalledWith("sourceMounts:finishScan", expect.anything());
    // Still refused: a round that gets nowhere is a failure, so the caller waits longer.
    const again = { mode: "tree", pageId: id(1), copy: true, rootNodeId: first.rootNodeId, queue: first.next };
    expect((await post(again)).ok).toBe(false);
    refused = false;
    const rest = await (await post(again)).json();
    expect(rest).toMatchObject({ added: 2, folders: 0, next: null });
    expect(created.map((page) => page.title)).toEqual(["Biology", "Genetics", "Cells", "Organelles"]);
    expect(mocks.convexMutation.mock.calls.filter(([name]) => name === "orgTree:createFolder")).toHaveLength(2);
  });
});
