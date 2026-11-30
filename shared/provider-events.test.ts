import { describe, expect, it } from "vitest";
import {
  channelToken,
  dedupeEvents,
  dropEchoes,
  gatherWindowMs,
  googleEvent,
  graphAbility,
  graphEvents,
  notionEvents,
  notionSignature,
  parseBatch,
  readChannelToken,
  sameText,
  signBatch,
  verifyBatch,
  type ProviderEvent,
} from "./provider-events";

/*
 * The one change pipeline (03): a ping is checked, gathered per connection
 * and sent to Convex as one signed batch. These are the checks both sides
 * run.
 */

const KEY = "events-key-for-tests";
const CONNECTION = "k17abcdef0123456";

describe("channel tokens", () => {
  it("name their connection, and only for the key and provider that made them", async () => {
    const token = await channelToken(KEY, "google", CONNECTION);
    expect(await readChannelToken(KEY, "google", token)).toBe(CONNECTION);
    expect(await readChannelToken("another-key", "google", token)).toBeNull();
    expect(await readChannelToken(KEY, "microsoft", token)).toBeNull();
  });

  it("refuse anything forged or malformed", async () => {
    const token = await channelToken(KEY, "google", CONNECTION);
    expect(await readChannelToken(KEY, "google", token.replace(CONNECTION, "k17zzzzzz0123456"))).toBeNull();
    expect(await readChannelToken(KEY, "google", "no-dot")).toBeNull();
    expect(await readChannelToken(KEY, "google", `bad id!.${token.split(".")[1]}`)).toBeNull();
    expect(await readChannelToken(KEY, "google", "x".repeat(300))).toBeNull();
    expect(await readChannelToken(KEY, "google", null)).toBeNull();
  });
});

describe("batch signatures", () => {
  it("verify the body they signed and nothing else", async () => {
    const body = JSON.stringify({ events: [], pings: 3, sentAt: 1 });
    const header = await signBatch(KEY, body);
    expect(header).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(await verifyBatch(KEY, body, header)).toBe(true);
    expect(await verifyBatch(KEY, `${body} `, header)).toBe(false);
    expect(await verifyBatch(KEY, body, null)).toBe(false);
  });

  it("compare without caring where strings differ", () => {
    expect(sameText("abc", "abc")).toBe(true);
    expect(sameText("abc", "abd")).toBe(false);
    expect(sameText("abc", "ab")).toBe(false);
  });

  it("match Notion's own signature over the raw body", async () => {
    expect(await notionSignature("secret", "{}")).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(await notionSignature("secret", "{}")).not.toBe(await notionSignature("other", "{}"));
  });
});

describe("reading pings", () => {
  it("keeps Notion's page events, with their authors, and drops the rest", () => {
    const [event] = notionEvents({
      type: "page.content_updated", workspace_id: "ws", entity: { id: "page-1", type: "page" },
      authors: [{ id: "bot-1", type: "bot" }, { id: 4 }], data: { parent: { id: "page-0", type: "page" } },
    });
    expect(event).toEqual({
      provider: "notion", key: "notion:ws", ability: "files", resource: "page-1",
      notion: { type: "page.content_updated", pageId: "page-1", parentId: "page-0", workspaceId: "ws", authors: [{ id: "bot-1", type: "bot" }] },
    });
    expect(notionEvents({ type: "database.created", workspace_id: "ws", entity: { id: "d", type: "database" } })).toEqual([]);
    expect(notionEvents({ type: "page.created", entity: { id: "p", type: "page" } })).toEqual([]);
  });

  it("treats Drive's hello after watching as nothing", () => {
    expect(googleEvent({ channelId: "ch", state: "sync" }, CONNECTION)).toBeNull();
    expect(googleEvent({ channelId: null, state: "change" }, CONNECTION)).toBeNull();
    expect(googleEvent({ channelId: "ch", state: "change" }, CONNECTION)).toMatchObject({ provider: "google", key: CONNECTION, channelId: "ch" });
  });

  it("files Graph's resources under the right ability", () => {
    expect(graphAbility("/me/drive/root")).toBe("files");
    expect(graphAbility("/me/events")).toBe("calendar");
    expect(graphAbility("/me/mailFolders('inbox')/messages")).toBe("mail");
    expect(graphAbility("/me/todo/lists/abc/tasks")).toBe("tasks");
  });

  it("keeps only Graph notifications carrying a valid clientState, and their lifecycle notes", async () => {
    const clientState = await channelToken(KEY, "microsoft", CONNECTION);
    const events = await graphEvents(KEY, {
      value: [
        { subscriptionId: "sub-1", clientState, resource: "/me/drive/root" },
        { subscriptionId: "sub-2", clientState: "forged.token", resource: "/me/drive/root" },
        { subscriptionId: "sub-1", clientState, lifecycleEvent: "reauthorizationRequired" },
      ],
    });
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ provider: "microsoft", connectionId: CONNECTION, channelId: "sub-1", ability: "files" });
    expect(events[1]).toMatchObject({ lifecycle: "reauthorizationRequired" });
    expect(await graphEvents(KEY, { nothing: true })).toEqual([]);
  });
});

describe("gathering", () => {
  const drive = (resource = "drive"): ProviderEvent => ({ provider: "google", key: CONNECTION, ability: "files", resource });

  it("waits 5 seconds for files and 10 for the rest", () => {
    expect(gatherWindowMs("files")).toBe(5_000);
    expect(gatherWindowMs("calendar")).toBe(10_000);
  });

  it("turns the same change said many times into one", () => {
    expect(dedupeEvents([drive(), drive(), drive("other")])).toHaveLength(2);
    const lifecycle = { ...drive(), lifecycle: "missed" as const };
    expect(dedupeEvents([drive(), lifecycle])).toHaveLength(2);
  });

  it("drops Notion edits made only by the connection's own bot", () => {
    const by = (authors: Array<{ id: string; type: string }>): ProviderEvent => ({
      provider: "notion", key: "notion:ws", ability: "files", resource: "p",
      notion: { type: "page.content_updated", pageId: "p", workspaceId: "ws", authors },
    });
    const ours = by([{ id: "bot-1", type: "bot" }]);
    const mixed = by([{ id: "bot-1", type: "bot" }, { id: "ana", type: "person" }]);
    expect(dropEchoes([ours, mixed], ["bot-1"])).toEqual([mixed]);
    expect(dropEchoes([ours], [])).toEqual([ours]);
  });
});

describe("parsing a batch", () => {
  it("leaves out malformed events rather than failing the rest", () => {
    const batch = parseBatch(JSON.stringify({
      events: [{ provider: "google", key: "k", ability: "files", resource: "drive" }, { provider: "dropbox", key: "k", ability: "files", resource: "x" }, null],
      pings: 4.7,
      sentAt: 10,
    }));
    expect(batch).toEqual({ events: [{ provider: "google", key: "k", ability: "files", resource: "drive" }], pings: 4, sentAt: 10 });
  });

  it("refuses anything that isn't a batch", () => {
    expect(parseBatch("not json")).toBeNull();
    expect(parseBatch(JSON.stringify({ events: "x", pings: 1 }))).toBeNull();
  });
});
