import { describe, expect, it } from "vitest";
import {
  EMPTY_PANES,
  MAIN_TAB_LIMIT,
  SIDE_TAB_LIMIT,
  closeTab,
  cycle,
  follow,
  frontKept,
  moveTab,
  openTab,
  readPanes,
  rememberFront,
  retitle,
  seedForAddress,
  type PaneTab,
  type Panes,
  type TabSeed,
} from "../pane-model";

const page = (ref: string): TabSeed => ({ kind: "page", ref, href: ref, title: ref.slice(1), glyph: "home" });
const thread = (id: string): TabSeed => ({ kind: "thread", ref: id, href: `/home?threadId=${id}`, title: "Thread", glyph: "conversations" });

function withMain(...refs: string[]): Panes {
  let panes = EMPTY_PANES;
  for (const ref of refs) panes = openTab(panes, "main", page(ref)).panes;
  return panes;
}
const refs = (panes: Panes, pane: "main" | "side" = "main") => panes[pane].map((tab) => tab.ref);
const front = (panes: Panes) => panes.main.find((tab) => tab.id === panes.mainActive)?.ref;

describe("seedForAddress", () => {
  it("makes a thread tab from the full thread view's address", () => {
    expect(seedForAddress("/home?threadId=abc")).toMatchObject({ kind: "thread", ref: "abc", href: "/home?threadId=abc" });
  });

  it("makes an artifact tab from a Library work", () => {
    expect(seedForAddress("/library/w%201")).toMatchObject({ kind: "artifact", ref: "w 1" });
  });

  it("folds a sub-page into its page's tab", () => {
    const sub = seedForAddress("/connections/computers");
    expect(sub).toMatchObject({ kind: "page", ref: "/connections", href: "/connections/computers" });
    expect(seedForAddress("/connections").ref).toBe(sub.ref);
  });
});

describe("follow", () => {
  it("adds a tab when none is in front", () => {
    const panes = follow(EMPTY_PANES, "/library");
    expect(refs(panes)).toEqual(["/library"]);
    expect(front(panes)).toBe("/library");
  });

  it("changes the tab in front, like a browser tab", () => {
    const panes = follow(withMain("/library"), "/calendar");
    expect(refs(panes)).toEqual(["/calendar"]);
  });

  it("brings forward a tab that already shows the place", () => {
    const start = withMain("/library", "/calendar");
    const panes = follow(start, "/library");
    expect(refs(panes)).toEqual(["/library", "/calendar"]);
    expect(front(panes)).toBe("/library");
  });
});

describe("openTab", () => {
  it("doesn't open the same thing twice", () => {
    const once = openTab(EMPTY_PANES, "side", thread("t1")).panes;
    const twice = openTab(once, "side", thread("t1")).panes;
    expect(twice.side).toHaveLength(1);
  });

  it("drops the oldest tab past the limit, never the new one", () => {
    let panes = EMPTY_PANES;
    for (let i = 0; i <= MAIN_TAB_LIMIT; i += 1) panes = openTab(panes, "main", page(`/p${i}`)).panes;
    expect(panes.main).toHaveLength(MAIN_TAB_LIMIT);
    expect(refs(panes)[0]).toBe("/p1");
    expect(front(panes)).toBe(`/p${MAIN_TAB_LIMIT}`);

    let side = EMPTY_PANES;
    for (let i = 0; i <= SIDE_TAB_LIMIT; i += 1) side = openTab(side, "side", thread(`t${i}`)).panes;
    expect(side.side).toHaveLength(SIDE_TAB_LIMIT);
  });

  it("opens at a given place in the row", () => {
    const panes = openTab(withMain("/a", "/b"), "main", page("/c"), 1).panes;
    expect(refs(panes)).toEqual(["/a", "/c", "/b"]);
  });
});

describe("closeTab", () => {
  it("brings the next tab forward, else the one before", () => {
    const start = withMain("/a", "/b", "/c");
    const middle = start.main[1]!.id;
    const activeMiddle = { ...start, mainActive: middle };
    expect(closeTab(activeMiddle, "main", middle).front?.ref).toBe("/c");
    const last = start.main[2]!.id;
    expect(closeTab(start, "main", last).front?.ref).toBe("/b");
  });

  it("keeps the tab in front when another one closes", () => {
    const start = withMain("/a", "/b");
    const result = closeTab(start, "main", start.main[0]!.id);
    expect(result.front?.ref).toBe("/b");
    expect(refs(result.panes)).toEqual(["/b"]);
  });
});

describe("moveTab", () => {
  it("reorders within a row", () => {
    const start = withMain("/a", "/b", "/c");
    expect(refs(moveTab(start, start.main[2]!.id, "main", 0))).toEqual(["/c", "/a", "/b"]);
  });

  it("moves a tab across panes, keeping its id", () => {
    const start = openTab(withMain("/a"), "main", thread("t1")).panes;
    const id = start.main[1]!.id;
    const moved = moveTab(start, id, "side");
    expect(refs(moved)).toEqual(["/a"]);
    expect(moved.side.map((tab) => tab.id)).toEqual([id]);
    expect(moved.sideActive).toBe(id);
    expect(front(moved)).toBe("/a");
  });
});

describe("cycle", () => {
  it("goes round the ends both ways", () => {
    const panes = withMain("/a", "/b", "/c");
    expect(cycle(panes, "main", 1)?.ref).toBe("/a");
    expect(cycle(panes, "main", -1)?.ref).toBe("/b");
    expect(cycle(EMPTY_PANES, "side", 1)).toBeNull();
  });
});

describe("retitle", () => {
  it("names every tab holding the thing, in both panes", () => {
    let panes = openTab(EMPTY_PANES, "main", thread("t1")).panes;
    panes = openTab(panes, "side", thread("t1")).panes;
    const named = retitle(panes, "thread", "t1", "Physics IA");
    expect([...named.main, ...named.side].map((tab) => tab.title)).toEqual(["Physics IA", "Physics IA"]);
  });

  it("returns the same object when nothing changes", () => {
    const panes = openTab(EMPTY_PANES, "main", thread("t1")).panes;
    expect(retitle(panes, "thread", "t1", "Thread")).toBe(panes);
  });
});

describe("readPanes", () => {
  it("drops malformed tabs and pages that can't sit beside", () => {
    const panes = readPanes({
      main: [{ id: "1", kind: "page", ref: "/a", href: "/a", title: "A", glyph: "home" }, { id: "2", kind: "page", ref: "/b", href: "https://evil.example", title: "B", glyph: "home" }, null],
      mainActive: "2",
      side: [{ id: "3", kind: "page", ref: "/library", href: "/library", title: "L", glyph: "home" }, { id: "4", kind: "page", ref: "side:account:x", href: "/connections?open=x", title: "X", glyph: "google" }],
      sideActive: "3",
    });
    expect(panes.main.map((tab) => tab.id)).toEqual(["1"]);
    expect(panes.mainActive).toBe("1");
    expect(panes.side.map((tab) => tab.id)).toEqual(["4"]);
    // Nothing in front beside means it was closed: it stays closed.
    expect(panes.sideActive).toBeNull();
  });
});

describe("what each page has in front beside it", () => {
  const work = (id: string, page?: string): PaneTab => ({ id, kind: "artifact", ref: id, href: `/library/${id}`, title: id, glyph: "document", ...(page ? { page } : {}) });
  const chat: PaneTab = { id: "chat", kind: "thread", ref: "chat", href: "/home?threadId=chat", title: "Chat", glyph: "conversations" };

  it("closing the last one here leaves the page with nothing, and other pages with their own", () => {
    const side = [work("a"), work("b", "library")];
    let panes: Panes = rememberFront({ ...EMPTY_PANES, side, sideActive: "b" }, "library");
    panes = rememberFront({ ...panes, sideActive: "a" }, undefined);
    panes = rememberFront(closeTab(panes, "side", "a").panes, undefined);
    panes = rememberFront({ ...panes, sideActive: null }, undefined);
    expect(frontKept(panes, undefined)).toBeNull();
    expect(frontKept(panes, "library")).toBe("b");
  });

  it("a thread comes along to every page until it is closed", () => {
    let panes: Panes = rememberFront({ ...EMPTY_PANES, side: [work("a"), chat], sideActive: "chat" }, "library");
    expect(frontKept(panes, undefined)).toBe("chat");
    expect(frontKept(panes, "library")).toBe("chat");
    expect(frontKept(panes, "home")).toBeNull();
    panes = rememberFront({ ...closeTab(panes, "side", "chat").panes, sideActive: null }, "library");
    expect(frontKept(panes, undefined)).toBeNull();
  });

  it("starts empty from nothing", () => {
    expect(readPanes(null)).toEqual(EMPTY_PANES);
    expect(readPanes("junk")).toEqual(EMPTY_PANES);
  });
});
