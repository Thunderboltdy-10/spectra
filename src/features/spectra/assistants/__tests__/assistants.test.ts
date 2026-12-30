import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { originFor, routeFor } from "../../../../../workers/assistants/src/routes.mjs";
import { documentFromMarkdown } from "../../ai/harness/authoring/document";
import { clearlyNamed, holdsAll, matchWork, type Candidate } from "../match";
import { assistantFor, authorizeRequest, declineAddress, exchangeToken, readConnectRequest, registerClient } from "../oauth";
import { documentRegions, drawingSources, editRegion, writtenRegions } from "../regions";
import { openToken, sealToken } from "../tokens";

const convexMutation = vi.hoisted(() => vi.fn());
vi.mock("@/lib/convex-server", () => ({ convexMutation, convexQuery: vi.fn() }));
vi.mock("@/lib/scheduled-callback", () => ({ asConnected: (_who: string, task: () => unknown) => task() }));

const ORIGIN = "https://one.example";
const CALLBACK = "https://chatgpt.com/connector/callback";
const verifier = "v".repeat(43);
const challenge = createHash("sha256").update(verifier).digest("base64url");

beforeAll(() => {
  process.env.SPECTRA_COLLAB_TOKEN_SECRET ||= "test-secret-test-secret-test-secret-test";
});

describe("the public address", () => {
  it("lets through the listed routes and nothing else of the app", () => {
    expect(routeFor("POST", "/mcp")).toEqual({ path: "/api/assistants/mcp" });
    expect(routeFor("GET", "/oauth/authorize?state=1")).toEqual({ path: "/api/assistants/oauth/authorize?state=1" });
    expect(routeFor("POST", "/view/room?x=1")).toEqual({ path: "/api/assistants/view/room" });
    expect(routeFor("GET", "/view/assets/view-A1.js")).toEqual({ asset: "view-A1.js" });
    expect(routeFor("UPGRADE", "/_spectra/realtime")).toEqual({ realtime: true });
    expect(routeFor("POST", "/_spectra/convex/api/query")).toMatchObject({ liveData: "/api/query" });
    for (const [method, address] of [
      ["POST", "/_spectra/convex/api/mutation"],
      ["GET", "/"],
      ["GET", "/library"],
      ["POST", "/api/assistants/mcp"],
      ["GET", "/oauth/token"],
      ["GET", "/mcp/../api/health"],
      ["GET", "/view/assets/../secret"],
      ["GET", "/view/assets/a..b"],
      ["GET", "/constructor"],
      ["UPGRADE", "/_next/webpack-hmr"],
    ])
      expect(routeFor(method, address), `${method} ${address}`).toBeNull();
  });

  it("answers only to its own names", () => {
    expect(originFor("a.trycloudflare.com", 3010, "a.trycloudflare.com")).toBe("https://a.trycloudflare.com");
    expect(originFor("localhost:3010", 3010, null)).toBe("http://localhost:3010");
    expect(originFor("evil.example", 3010, "a.trycloudflare.com")).toBeNull();
  });
});

describe("tokens", () => {
  it("open for their own purpose and address, until they lapse", async () => {
    const token = await sealToken("view", ORIGIN, { grantId: "g" }, 60);
    expect(token).not.toContain("grantId");
    expect(await openToken("view", ORIGIN, token)).toMatchObject({ grantId: "g" });
    expect(await openToken("access", ORIGIN, token)).toBeNull();
    expect(await openToken("view", "https://two.example", token)).toBeNull();
    expect(await openToken("view", ORIGIN, `${token.slice(0, -2)}xx`)).toBeNull();
    expect(await openToken("view", ORIGIN, await sealToken("view", ORIGIN, {}, -10))).toBeNull();
  });
});

describe("connecting an assistant", () => {
  it("names it by where it answers and refuses other addresses", async () => {
    expect(assistantFor(CALLBACK)).toBe("ChatGPT");
    expect(assistantFor("https://claude.ai/api/mcp/auth_callback")).toBe("Claude");
    for (const uri of ["https://chatgpt.com.evil.example/", "http://chatgpt.com/", "https://user@claude.ai/", "javascript:alert(1)", "nonsense"]) expect(assistantFor(uri), uri).toBeNull();
    await expect(registerClient(ORIGIN, { client_name: "ChatGPT", redirect_uris: ["https://evil.example/"] })).rejects.toMatchObject({ code: "invalid_redirect_uri" });
  });

  const ask = async (change: Record<string, string> = {}) => {
    const client = await registerClient(ORIGIN, { client_name: "ChatGPT", redirect_uris: [CALLBACK] });
    const params = { response_type: "code", client_id: client.client_id, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: "S256", state: "s", ...change };
    return { client, sealed: await authorizeRequest(ORIGIN, new URLSearchParams(params)) };
  };

  it("checks the request before anyone is asked", async () => {
    await expect(ask({ redirect_uri: "https://chatgpt.com/elsewhere" })).rejects.toMatchObject({ code: "invalid_client" });
    await expect(ask({ code_challenge_method: "plain" })).rejects.toMatchObject({ code: "invalid_request" });
    await expect(ask({ resource: "https://two.example/mcp" })).rejects.toMatchObject({ code: "invalid_target" });
    const { sealed } = await ask({ scope: "work.write admin" });
    const request = (await readConnectRequest(sealed))!;
    expect(request).toMatchObject({ assistantName: "ChatGPT", scopes: ["work.read", "work.write"] });
    const back = new URL(declineAddress(request));
    expect(Object.fromEntries(back.searchParams)).toEqual({ error: "access_denied", state: "s", iss: ORIGIN });
  });

  it("gives tokens only to the client and verifier the code was made for", async () => {
    const { client, sealed } = await ask();
    const { approve } = await import("../oauth");
    convexMutation.mockResolvedValueOnce("grant1");
    const code = new URL(await approve((await readConnectRequest(sealed))!, "ana", false)).searchParams.get("code")!;
    expect(convexMutation).toHaveBeenLastCalledWith("assistantGrants:create", expect.objectContaining({ scopes: ["work.read"] }));
    const form = (change: Record<string, string> = {}) => new URLSearchParams({ grant_type: "authorization_code", code, client_id: client.client_id, redirect_uri: CALLBACK, code_verifier: verifier, ...change });
    await expect(exchangeToken(ORIGIN, form({ code_verifier: "w".repeat(43) }))).rejects.toMatchObject({ code: "invalid_grant" });
    await expect(exchangeToken(ORIGIN, form({ client_id: "someone else" }))).rejects.toMatchObject({ code: "invalid_grant" });
    convexMutation.mockResolvedValueOnce({ ok: true, generation: 0, scopes: ["work.read"] });
    const tokens = await exchangeToken(ORIGIN, form());
    expect(tokens.scope).toBe("work.read");
    expect(await openToken("access", `${ORIGIN}/mcp`, tokens.access_token)).toMatchObject({ grantId: "grant1", clerkId: "ana" });
    convexMutation.mockRejectedValueOnce(new Error("ASSISTANT_GRANT_ENDED: over"));
    await expect(exchangeToken(ORIGIN, new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client.client_id }))).rejects.toMatchObject({ code: "invalid_grant" });
  });
});

describe("an edit to one passage", () => {
  const content = documentFromMarkdown("# Tax\n\nBuyers pay more.\n\nSellers keep less.", null);
  const [, buyers, sellers] = documentRegions(content);

  it("changes that passage and leaves the rest as it was", () => {
    const edited = editRegion(content, { region: buyers!.region, base: buyers!.base, how: "replace", text: "Buyers pay **most** of it." });
    if (!edited.ok) throw new Error(edited.reason);
    const after = documentRegions(edited.content);
    expect(after.map(({ text }) => text)).toEqual(["# Tax", "Buyers pay **most** of it.", "Sellers keep less."]);
    expect(after[2]).toEqual(sellers);
  });

  it("shows what a diagram draws, but only lets its words be changed", () => {
    const drawn = documentFromMarkdown('```visual Two areas\n<svg viewBox="0 0 9 9"><text x="1" y="1">A</text></svg>\n```\n\nFigure 1.', null);
    const [diagram] = documentRegions(drawn);
    expect(diagram).toMatchObject({ text: "[Diagram: Two areas]", editable: false });
    expect(drawingSources(drawn).get(diagram!.region)).toContain('<text x="1" y="1">A</text>');
    expect(editRegion(drawn, { region: diagram!.region, base: diagram!.base, how: "replace", text: "x" })).toMatchObject({ ok: false, reason: "not_text" });
  });

  it("is refused when the passage has changed or gone", () => {
    expect(editRegion(content, { region: buyers!.region, base: "older", how: "replace", text: "x" })).toMatchObject({ ok: false, reason: "changed", current: { text: "Buyers pay more." } });
    expect(editRegion(content, { region: "nowhere", base: "x", how: "replace", text: "x" })).toEqual({ ok: false, reason: "missing" });
  });

  it("names what an edit wrote though a Word file gave it an id of its own", () => {
    const before = documentFromMarkdown("Same words.\n\nThe end.", null);
    const end = documentRegions(before)[1]!;
    const edited = editRegion(before, { region: end.region, base: end.base, how: "insert_after", text: "Same words." });
    if (!edited.ok) throw new Error(edited.reason);
    const sent = edited.content;
    const [id] = edited.regions;
    const saved = JSON.parse(JSON.stringify(sent).replaceAll(id!, "docx:paragraph:1"));
    expect(writtenRegions(before, sent, [id!], saved)).toMatchObject([{ region: "docx:paragraph:1", text: "Same words." }]);
    expect(writtenRegions(before, sent, [id!], sent)).toMatchObject([{ region: id }]);
    expect(writtenRegions(before, sent, [id!], before)).toEqual([]);
  });
});

describe("finding work from a few words", () => {
  const work = (id: string, title: string, about: string, ...texts: string[]): Candidate => ({
    id,
    active: true,
    title,
    about,
    documents: [{ artifactId: `${id}-doc`, regions: texts.map((text, index) => ({ region: `${id}-${index}`, base: "", text, editable: true })) }],
  });
  const all = [
    work("econ", "Economics IA · Sugar tax", "Say who carries the cost", "The council introduced a tax.", "Figure 1. After the tax, buyers pay more. The diagram shows both areas."),
    work("bio", "Biology IA · Caffeine and Daphnia", "Heart rate at five concentrations", "Each beaker held one concentration."),
  ];

  it("finds one by name or by what is in it, and the passage meant", () => {
    expect(matchWork("Econ IA", all)).toMatchObject({ state: "one", id: "econ" });
    expect(matchWork("diagram where buyers pay more", all)).toEqual({ state: "one", id: "econ", place: { artifactId: "econ-doc", region: "econ-1" } });
  });

  it("asks when two fit and never offers a lookalike", () => {
    expect(matchWork("my IA", all)).toMatchObject({ state: "several" });
    expect(matchWork("", all)).toMatchObject({ state: "several" });
    expect(matchWork("French oral", all)).toEqual({ state: "none" });
    expect(matchWork("chemistry lab report", [work("trip", "Geography field trip report", "Report on the river")])).toEqual({ state: "none" });
  });

  it("opens an artifact in no work by its name, when only one is meant", () => {
    const items = ["Chemistry Lab Report: Rate of Reaction", "Chemistry revision", "Biology lab report"].map((title) => ({ title }));
    expect(clearlyNamed("chemistry lab report", items)).toBe(items[0]);
    expect(clearlyNamed("chemistry", items)).toBeUndefined();
    expect(clearlyNamed("lab report", items)).toBeUndefined();
    expect(clearlyNamed("physics lab report", items)).toBeUndefined();
  });

  it("knows a title that has every word from one that shares a few", () => {
    expect(holdsAll("coral reef essay", "Essay on coral reefs")).toBe(true);
    expect(holdsAll("coral reef essay", "English Hamlet essay")).toBe(false);
    expect(holdsAll("", "English Hamlet essay")).toBe(false);
  });
});

describe("the icon a host draws", () => {
  // Claude takes only a PNG written out, under 10 KB. ChatGPT makes a stencil of it, so there it is one line drawing.
  it("is a small picture of its own, in colour and as a drawing", async () => {
    const { PRISM, PRISM_LINE } = await import("../icons");
    for (const { src, mimeType } of [PRISM, PRISM_LINE]) {
      expect(mimeType).toBe("image/png");
      expect(src).toMatch(/^data:image\/png;base64,iVBOR/);
      expect(Buffer.from(src.split(",")[1]!, "base64").byteLength).toBeLessThan(10_000);
    }
    expect(PRISM.src).not.toBe(PRISM_LINE.src);
  });
});
