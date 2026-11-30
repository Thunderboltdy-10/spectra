import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const gateway = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("../gateway", () => ({ connectorGateway: gateway }));
vi.mock("../crypto", () => ({
  openTokens: () => ({ accessToken: "old-access", refreshToken: "old-refresh", expiresAt: Date.now() + 3_600_000, scope: "Files.ReadWrite" }),
  sealTokens: (tokens: unknown) => ({ sealed: tokens }),
}));

import {
  GraphError,
  abilitiesOfScope,
  grantIdentity,
  graphClient,
  graphRemoteError,
  isAdminConsentError,
  kindOfName,
  microsoftScopes,
} from "./api";

/*
 * Microsoft as one connection sees it (03, "Microsoft"): each ability asks
 * only for its own scopes, a school that refuses outside apps is told
 * plainly, and Graph's answers (429, 401, 412, 404) become what bindings
 * understand. Graph itself is a stubbed fetch.
 */

const CONNECTION = { _id: "conn123456", accountId: "acc1", externalId: "tenant!user", token: { ciphertext: "c", nonce: "n", authTag: "a", keyVersion: 1 } };

function answer(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

describe("scopes", () => {
  it("asks for identity plus only the abilities ticked", () => {
    expect(microsoftScopes(["files"])).toEqual(["openid", "email", "profile", "offline_access", "User.Read", "Files.ReadWrite"]);
    expect(microsoftScopes(["files", "mail"])).toContain("Mail.Send");
  });

  it("reads which abilities a grant switched on, with or without Graph's address", () => {
    expect(abilitiesOfScope("https://graph.microsoft.com/Files.ReadWrite openid User.Read")).toEqual(["files"]);
    expect(abilitiesOfScope("Mail.ReadWrite")).toEqual([]);
    expect(abilitiesOfScope("Mail.ReadWrite Mail.Send Calendars.ReadWrite")).toEqual(["calendar", "mail"]);
    expect(abilitiesOfScope(undefined)).toEqual([]);
  });

  it("recognises a school that needs its IT's approval", () => {
    expect(isAdminConsentError("access_denied", "AADSTS65001: The user or administrator has not consented")).toBe(true);
    expect(isAdminConsentError("consent_required", "Need admin approval")).toBe(true);
    expect(isAdminConsentError("access_denied", "The user cancelled")).toBe(false);
  });
});

describe("files", () => {
  it("knows which OneDrive files Spectra links, by name", () => {
    expect(kindOfName("Essay.DOCX")).toBe("onedrive_docx");
    expect(kindOfName("Budget.xlsx")).toBe("onedrive_xlsx");
    expect(kindOfName("Talk.pptx")).toBe("onedrive_pptx");
    expect(kindOfName("notes.txt")).toBeUndefined();
    expect(kindOfName(undefined)).toBeUndefined();
  });

  it("says a missing or forbidden file the way a binding understands", () => {
    expect(() => graphRemoteError(new GraphError(404, "itemNotFound", "x"))).toThrow(/REMOTE_GONE/);
    expect(() => graphRemoteError(new GraphError(403, "accessDenied", "x"))).toThrow(/REMOTE_FORBIDDEN/);
    expect(() => graphRemoteError(new Error("other"))).toThrow("other");
  });
});

describe("the account a grant belongs to", () => {
  beforeEach(() => {
    vi.stubEnv("MICROSOFT_CLIENT_ID", "client-1");
    vi.stubEnv("MICROSOFT_CLIENT_SECRET", "secret");
  });
  afterEach(() => vi.unstubAllEnvs());

  const token = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;

  it("is the directory and the person together, with their email", () => {
    expect(grantIdentity({ access_token: "a", id_token: token({ oid: "u1", tid: "t1", aud: "client-1", preferred_username: "ana@school.org" }) } as never))
      .toEqual({ externalId: "t1!u1", email: "ana@school.org", name: undefined });
  });

  it("refuses a token meant for another app", () => {
    expect(() => grantIdentity({ access_token: "a", id_token: token({ oid: "u1", aud: "someone-else" }) } as never)).toThrow(/MICROSOFT_TOKEN_FAILED/);
  });
});

describe("talking to Graph", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("MICROSOFT_CLIENT_ID", "client-1");
    vi.stubEnv("MICROSOFT_CLIENT_SECRET", "secret");
    fetchMock.mockReset();
    gateway.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("lists a folder's children with the stored token", async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { value: [{ id: "1", name: "Essay.docx" }] }));
    const children = await graphClient(CONNECTION).children("root");
    expect(children).toEqual([{ id: "1", name: "Essay.docx" }]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain("/me/drive/items/root/children");
    expect((init?.headers as Record<string, string>).authorization).toBe("Bearer old-access");
  });

  it("turns a 429 into a wait the binding sits out", async () => {
    fetchMock.mockResolvedValueOnce(answer(429, { error: { code: "tooManyRequests" } }, { "retry-after": "17" }));
    await expect(graphClient(CONNECTION).item("abc")).rejects.toThrow("RATE_LIMITED:17");
  });

  it("refreshes once on a 401, keeps the rotated refresh token, and tries again", async () => {
    fetchMock
      .mockResolvedValueOnce(answer(401, { error: { code: "InvalidAuthenticationToken" } }))
      .mockResolvedValueOnce(answer(200, { access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600 }))
      .mockResolvedValueOnce(answer(200, { id: "abc", name: "Essay.docx" }));
    const item = await graphClient(CONNECTION).item("abc");
    expect(item).toMatchObject({ id: "abc" });
    expect(gateway).toHaveBeenCalledWith("token", expect.objectContaining({ connectionId: CONNECTION._id, token: { sealed: expect.objectContaining({ refreshToken: "new-refresh" }) } }));
    expect((fetchMock.mock.calls[2]![1]?.headers as Record<string, string>).authorization).toBe("Bearer new-access");
  });

  it("says a file saved in Word meanwhile has moved, so it's merged rather than overwritten", async () => {
    fetchMock.mockResolvedValueOnce(answer(412, { error: { code: "preconditionFailed" } }));
    await expect(graphClient(CONNECTION).upload("abc", new Uint8Array([1, 2, 3]), '"etag"')).rejects.toThrow("CONNECTOR_REMOTE_MOVED");
    expect((fetchMock.mock.calls[0]![1]?.headers as Record<string, string>)["if-match"]).toBe('"etag"');
  });
});
