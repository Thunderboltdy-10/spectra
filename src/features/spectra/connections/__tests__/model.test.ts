import { describe, expect, it } from "vitest";
import {
  accountLine,
  accountNode,
  accountSentence,
  computerNode,
  curveTo,
  freePlace,
  mapSides,
  prismOptics,
  schoolLine,
  schoolNode,
  settlePlaces,
  stateSentence,
  usedIn,
  type AccountOverview,
  type ComputerSource,
  type Spot,
} from "../model";

/*
 * The map as plain data (03): each line's look is its most pressing state,
 * the sentence under the map names who needs what, and Used in says which
 * page each connection feeds.
 */

const NOW = new Date("2026-11-30T12:00:00Z").getTime();

function account(patch: Partial<AccountOverview> = {}): AccountOverview {
  return {
    _id: "c1", provider: "google", label: "Ana", nickname: "Google · school", colour: "blue",
    abilities: { files: "on", calendar: "not_yet", mail: "not_yet", tasks: "not_yet" },
    state: "active", createdAt: 0, email: "ana@school.org",
    folders: 1, files: 2, needsYou: 0, linked: 3, syncing: 0, paused: 0, syncedAt: NOW - 5 * 60_000,
    ...patch,
  };
}

const computer = (patch: Partial<ComputerSource> = {}): ComputerSource => ({ key: "computer:d1", kind: "computer", name: "Ana's laptop", state: "synced", folders: 2, files: 0, ...patch });

describe("an account's line", () => {
  it("shows the most pressing state", () => {
    expect(accountLine(account({ state: "revoked", needsYou: 2 }))).toBe("no-access");
    expect(accountLine(account({ needsYou: 1, syncing: 3 }))).toBe("needs-you");
    expect(accountLine(account({ errorCode: "RATE" }))).toBe("needs-you");
    expect(accountLine(account({ waitingUntil: NOW + 60_000 }))).toBe("waiting");
    expect(accountLine(account({ paused: 3 }))).toBe("paused");
    expect(accountLine(account({ syncing: 1 }))).toBe("syncing");
    expect(accountLine(account({ linked: 0, files: 0, folders: 0 }))).toBe("unused");
    expect(accountLine(account())).toBe("synced");
  });

  it("says it in one plain sentence", () => {
    expect(accountSentence(account(), NOW)).toBe("Everything from Google · school synced 5 min ago.");
    expect(accountSentence(account({ state: "revoked" }), NOW)).toBe("Google · school signed out. Sign in again to keep syncing.");
    expect(accountSentence(account({ needsYou: 2 }), NOW)).toBe("2 files from Google · school need you.");
    expect(accountSentence(account({ needsYou: 1 }), NOW)).toBe("1 file from Google · school needs you.");
    expect(accountSentence(account({ linked: 0 }), NOW)).toBe("Google · school is connected. Nothing comes from it yet.");
  });

  it("sits on the right in its own colour, linking to its page", () => {
    const node = accountNode(account(), NOW);
    expect(node).toMatchObject({ side: "right", tint: "var(--hue-blue)", glyph: "google", href: "/connections?open=c1", detail: "1 folder, 2 files" });
    expect(node.chips.map((chip) => chip.ability)).toEqual(["files", "calendar", "mail", "tasks"]);
  });

  it("shows a Notion workspace's pages only", () => {
    const node = accountNode(account({ provider: "notion", abilities: { files: "on", calendar: "off", mail: "off", tasks: "off" } }), NOW);
    expect(node.chips).toEqual([{ ability: "files", state: "on" }]);
    expect(node.glyph).toBe("notion");
  });
});

describe("a computer", () => {
  it("is dashed until a folder syncs", () => {
    expect(computerNode(computer({ folders: 0 }))).toMatchObject({ line: "unused", detail: "No folders yet", side: "left", href: "/connections/computers?device=d1" });
    expect(computerNode(computer()).line).toBe("synced");
    expect(computerNode(computer({ state: "needs-you", why: "A file was changed in two places." })).sentence).toBe("A file was changed in two places.");
  });
});

describe("the School", () => {
  const card = { status: "connected", running: false, failed: false, classes: 4, toReview: 0, updatedAt: NOW - 3_600_000 };

  it("reads ManageBac's state", () => {
    expect(schoolLine(card)).toBe("synced");
    expect(schoolLine({ ...card, running: true })).toBe("syncing");
    expect(schoolLine({ ...card, toReview: 2 })).toBe("needs-you");
    expect(schoolLine({ ...card, failed: true })).toBe("needs-you");
    expect(schoolLine({ ...card, status: "blocked" })).toBe("no-access");
  });

  it("sits below the prism with its classes", () => {
    expect(schoolNode(card, NOW)).toMatchObject({ side: "bottom", detail: "ManageBac · 4 classes", sentence: "ManageBac updated 1 h ago.", href: "/connections?open=school" });
    expect(schoolNode({ ...card, toReview: 1 }, NOW).sentence).toBe("1 change from ManageBac to look at.");
  });
});

describe("the sentence under the map", () => {
  it("names who needs what, most pressing first", () => {
    expect(stateSentence([])).toBe("Nothing is connected yet.");
    const synced = accountNode(account(), NOW);
    const needs = accountNode(account({ _id: "c2", nickname: "Notion", needsYou: 1 }), NOW);
    const out = accountNode(account({ _id: "c3", nickname: "OneDrive", state: "revoked" }), NOW);
    expect(stateSentence([synced])).toBe("Everything is synced.");
    expect(stateSentence([synced, needs])).toBe("1 file from Notion needs you.");
    expect(stateSentence([needs, out])).toBe("OneDrive signed out. Sign in again to keep syncing.");
    expect(stateSentence([accountNode(account({ linked: 0 }), NOW)])).toBe("Connected. Nothing syncs yet.");
  });

  it("sets the prism's mood", () => {
    expect(prismOptics([])).toBe("dormant");
    expect(prismOptics([accountNode(account(), NOW)])).toBe("completed");
    expect(prismOptics([accountNode(account({ syncing: 1 }), NOW)])).toBe("working");
    expect(prismOptics([accountNode(account({ needsYou: 1 }), NOW)])).toBe("waiting");
  });
});

describe("Used in", () => {
  it("says which connections feed each page", () => {
    const tiles = usedIn([account(), account({ _id: "c2", state: "revoked" })], [computer()], { library: "/library", calendar: "/calendar" });
    const library = tiles.find((tile) => tile.id === "library")!;
    expect(library.feeds.map((feed) => feed.id)).toEqual(["computer:d1", "c1"]);
    expect(library.line).toBe("2 connections bring files");
    const calendar = tiles.find((tile) => tile.id === "calendar")!;
    expect(calendar).toMatchObject({ href: "/calendar", feeds: [], line: "Connect Google or Microsoft to use your calendar here" });
  });

  it("says Gmail sends and offers to switch an ability on", () => {
    const gmail = account({ abilities: { files: "on", calendar: "off", mail: "on", tasks: "off" } });
    const tiles = usedIn([gmail], [], {});
    expect(tiles.find((tile) => tile.id === "mail")!.line).toBe("Google · school sends your mail");
    expect(tiles.find((tile) => tile.id === "calendar")!.line).toBe("Switch on Calendar for Google · school to use it here");
  });

  it("invites a first connection when nothing feeds the Library", () => {
    expect(usedIn([], [], {})[0]).toMatchObject({ feeds: [], line: "Connect a computer or an account to bring files in" });
  });
});

describe("the map's layout", () => {
  const of = (side: "left" | "right" | "bottom", count: number) => Array.from({ length: count }, (_, index) => ({ side, id: `${side}${index}` }));
  const spot = (left: number, top: number): Spot => ({ left, top, width: 200, height: 80, markX: left + 28, markY: top + 28, reach: 20 });
  const size = { w: 900, h: 400 };

  it("keeps the two columns about as long as each other", () => {
    const { left, right } = mapSides([...of("left", 1), ...of("right", 6), ...of("bottom", 1)]);
    expect(left.length + right.length).toBe(8);
    expect(Math.abs(left.length - right.length)).toBeLessThanOrEqual(1);
    expect(left[0]!.id).toBe("left0");
    expect(right[0]!.id).toBe("right0");
  });

  it("sends a moved node home when another stands there now, and keeps the rest", () => {
    const spots = { a: spot(0, 0), b: spot(0, 100), c: spot(600, 0) };
    expect(settlePlaces(spots, { a: { x: 0, y: 90 }, c: { x: -200, y: 200 } }, size)).toEqual({ c: { x: -200, y: 200 } });
    // Off the map, on a smaller window.
    expect(settlePlaces(spots, { c: { x: 400, y: 0 } }, size)).toEqual({});
  });

  it("puts one let go on top of another beside it", () => {
    const spots = { a: spot(0, 0), b: spot(300, 100) };
    const place = freePlace("a", { x: 290, y: 95 }, spots, {}, size)!;
    expect(settlePlaces(spots, { a: place }, size)).toEqual({ a: place });
    expect(Math.hypot(place.x - 290, place.y - 95)).toBeLessThan(120);
  });

  it("draws the line from the prism's side to the mark's near side", () => {
    const [start, , , end] = curveTo(spot(600, 160), { x: 0, y: 0 }, { x: 450, y: 200, reach: 50 });
    expect(start[0]).toBeGreaterThan(450);
    expect(end[0]).toBeLessThan(628);
  });
});
