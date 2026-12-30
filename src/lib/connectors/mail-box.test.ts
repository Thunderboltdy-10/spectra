import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAIL_CHANGES, NAMED_MAIL_CHANGES } from "../../../shared/mail-changes";

/*
 * A stand-in for Outlook and Gmail: no real mailbox is touched. It keeps every
 * call, so what must never be asked of a provider can be looked for.
 */
type Call = { method: string; url: string; body?: Record<string, unknown> };
let calls: Call[] = [];
let answer: (call: Call) => unknown = () => ({});
const client = {
  request: async (method: string, url: string, body?: Record<string, unknown>) => {
    const call = { method, url: decodeURIComponent(url), ...(body ? { body } : {}) };
    calls.push(call);
    return answer(call);
  },
};
let connection: Record<string, unknown>;
vi.mock("server-only", () => ({}));
vi.mock("./gateway", () => ({ connectorGateway: async () => connection }));
vi.mock("./google/api", async (original) => ({ ...(await original<typeof import("./google/api")>()), googleClient: () => client }));
vi.mock("./microsoft/api", async (original) => ({ ...(await original<typeof import("./microsoft/api")>()), graphClient: () => client }));
const { ownInbox } = await import("./mail-box");
const { GMAIL_READ_SCOPE } = await import("./google/api");
const { GraphError } = await import("./microsoft/api");

const outlookFolders: Record<string, { id: string; displayName: string; childFolderCount?: number }> = {
  // In Spanish, as Outlook names them for someone who uses it in Spanish.
  deleteditems: { id: "F-del", displayName: "Elementos eliminados" },
  junkemail: { id: "F-junk", displayName: "Correo no deseado" },
};
const outlook = (call: Call) => {
  const well = /\/me\/mailFolders\/(\w+)\?/.exec(call.url)?.[1];
  if (well) return outlookFolders[well] ?? {};
  if (call.method === "GET" && call.url.startsWith("/me/mailFolders?")) return { value: [...Object.values(outlookFolders), { id: "F-school", displayName: "School", childFolderCount: 1 }] };
  if (call.url.includes("/childFolders")) return { value: [{ id: "F-bio", displayName: "Biology" }] };
  if (call.method === "POST" && call.url === "/me/mailFolders") return { id: "F-new" };
  if (call.url.endsWith("?$select=categories")) return { categories: ["Trips"] };
  return {};
};
const gmail = (call: Call) => (call.method === "GET" && call.url.endsWith("/labels") ? { labels: [{ id: "TRASH", name: "TRASH", type: "system" }, { id: "L1", name: "School", type: "user" }] } : call.url.endsWith("/labels") ? { id: "L2" } : {});

const inbox = async (provider: "microsoft" | "google") => {
  connection = { _id: "c1", accountId: "ana", provider, state: "active", abilities: { mail: "on" }, scopes: [GMAIL_READ_SCOPE] };
  answer = provider === "microsoft" ? outlook : gmail;
  return ownInbox("c1", "ana");
};
beforeEach(() => void (calls = []));

describe.each(["microsoft", "google"] as const)("putting %s in order", (provider) => {
  it("does everything there is without ever sending or deleting", async () => {
    const box = await inbox(provider);
    for (const change of MAIL_CHANGES) expect(await box.change(["m1"], change, NAMED_MAIL_CHANGES.has(change) ? "School" : undefined)).toEqual({ done: ["m1"], failed: [] });
    expect(calls.filter(({ method }) => method === "DELETE")).toEqual([]);
    for (const { method, url, body } of calls.filter((call) => call.method !== "GET")) {
      expect(`${method} ${url}`).not.toMatch(/send|trash|permanentDelete|batchDelete|deleteditems|junk|spam/i);
      expect(JSON.stringify(body ?? {})).not.toMatch(/trash|spam|deleteditems|junk|F-del/i);
    }
  });
  it("refuses Trash and Junk as a place, by whatever name", async () => {
    const box = await inbox(provider);
    const names = ["Trash", "junk", "SPAM", ...(provider === "microsoft" ? ["Elementos eliminados", "correo no deseado", "Deleted Items", "deleteditems"] : [])];
    for (const name of names) await expect(box.change(["m1"], "move", name)).rejects.toThrow("MAIL_NOT_ALLOWED");
    expect(calls.filter(({ method }) => method !== "GET")).toEqual([]);
  });
  it("uses the folder or label there is, and makes one only when there is none", async () => {
    const box = await inbox(provider);
    await box.change(["m1", "m2"], "move", "school");
    expect(calls.some(({ method, url }) => method === "POST" && /(mailFolders|labels)$/.test(url))).toBe(false);
    await box.change(["m1"], "move", "Trips");
    expect(calls.filter(({ method, url }) => method === "POST" && /(mailFolders|labels)$/.test(url))).toHaveLength(1);
  });
});

it("keeps an Outlook email's other labels", async () => {
  await (await inbox("microsoft")).change(["m1"], "label", "School");
  expect(calls.at(-1)).toMatchObject({ method: "PATCH", body: { categories: ["Trips", "School"] } });
});

it("goes on when one email is gone, and says so when all of them are", async () => {
  const box = await inbox("microsoft");
  answer = (call) => {
    if (call.url.includes("gone")) throw new GraphError(404, "ErrorItemNotFound", "MICROSOFT_404: gone");
    return {};
  };
  expect(await box.change(["m1", "gone"], "archive")).toEqual({ done: ["m1"], failed: ["gone"] });
  await expect(box.change(["gone"], "archive")).rejects.toThrow("MAIL_REFUSED");
});

it("opens only an inbox of their own that Spectra may read", async () => {
  await inbox("google");
  await expect(ownInbox("c1", "someone-else")).rejects.toThrow("CONNECTION_NOT_FOUND");
  connection = { ...connection, scopes: [] };
  await expect(ownInbox("c1", "ana")).rejects.toThrow("MAIL_SEND_ONLY");
  connection = { ...connection, abilities: { mail: "off" } };
  await expect(ownInbox("c1", "ana")).rejects.toThrow("NO_ACCESS");
});
