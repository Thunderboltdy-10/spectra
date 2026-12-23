import { afterEach, describe, expect, it, vi } from "vitest";
import { documentFromMarkdown } from "../../ai/harness/authoring/document";
import { addChatFile, chatFileAddress, pictureSize, readChatFile, readyPicture } from "../files";
import { picturesLeft, withoutChatPictures } from "../pictures";
import { documentRegions, placePicture, showsPicture } from "../regions";
import { SKILL, SKILL_NAME, spectraSkill } from "../skill";

const convexMutation = vi.hoisted(() => vi.fn());
vi.mock("@/lib/convex-server", () => ({ convexMutation, convexQuery: vi.fn(), convexAction: vi.fn(), storeArtifactContent: vi.fn() }));
const createImportedArtifact = vi.hoisted(() => vi.fn(async (_given: { blueprintKey: string; title: string }) => ({ artifactId: "made" })));
vi.mock("@/lib/connectors/create-imported", () => ({ createImportedArtifact }));
const importResource = vi.hoisted(() => vi.fn(async (_given: { name: string }) => ({ artifactId: "file" })));
vi.mock("@/lib/import-resource-server", () => ({ importResource, mediaTypeFromName: (name: string) => (name.endsWith(".csv") ? "text/csv" : "application/octet-stream") }));

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const from = "https://files.oaiusercontent.com/file-1?sig=s";
const never = new AbortController().signal;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("a picture written as a path in the chat", () => {
  it("is left out of the words, and said to be missing", () => {
    const kept = "![Graph](https://example.com/graph.png)";
    const { given, left } = withoutChatPictures({ title: "![a](/mnt/data/a.png)", content: { markdown: `# Notes\n\n![My notes](/mnt/data/notes.webp)\n\n${kept}\n\n![](sandbox:/mnt/data/b.png)` } });
    expect(given).toEqual({ title: "![a](/mnt/data/a.png)", content: { markdown: `# Notes\n\n${kept}\n\n` } });
    expect(left).toEqual(["My notes", "picture"]);
    expect(picturesLeft(left, true)).toContain("add_picture");
    expect(picturesLeft(left, false)).not.toContain("add_picture");
    expect(withoutChatPictures({ text: kept }).left).toEqual([]);
    expect(picturesLeft([], true)).toBe("");
  });
});

describe("a file from the chat", () => {
  it("is only read from where ChatGPT keeps files", () => {
    for (const address of [from, "https://chatgpt.com/backend-api/estuary/content?id=1", "https://oaisdmntprnortheu.blob.core.windows.net/files/a/raw?sig=s"]) expect(chatFileAddress(address)?.href, address).toBe(address);
    for (const address of ["http://files.oaiusercontent.com/a", "https://oaiusercontent.com.evil.example/a", "https://evilopenai.com/a", "https://other.blob.core.windows.net/a", "https://oaisdmntprx.blob.core.windows.net.evil.example/a", "https://user:pass@chatgpt.com/a", "https://chatgpt.com:8443/a", "https://169.254.169.254/latest", "file:///etc/passwd", "nonsense"])
      expect(chatFileAddress(address), address).toBeNull();
  });

  it("is refused when its address leads somewhere else, before anything is asked of that place", async () => {
    const fetched = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://169.254.169.254/latest" } }));
    vi.stubGlobal("fetch", fetched);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(readChatFile({ download_url: from, file_id: "f" }, never)).rejects.toThrow("ASSISTANT_FILE_REFUSED");
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("is added once, and again only when what it became has gone", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("a,b\n1,2")));
    const add = (stillThere: boolean) => addChatFile({ file: { download_url: from, file_id: "f", file_name: "Costs.csv" }, grantId: "g", assistantName: "ChatGPT", signal: never, stillThere: async () => stillThere });
    convexMutation.mockResolvedValueOnce({ state: "new", editId: "e", executionId: "x" });
    expect(await add(true)).toEqual({ artifactId: "made", replayed: false });
    expect(createImportedArtifact).toHaveBeenCalledWith(expect.objectContaining({ blueprintKey: "sheets", title: "Costs" }));
    const settled = convexMutation.mock.calls.at(-1)![1] as { saved: boolean; receipt: string };
    expect(settled.saved).toBe(true);

    convexMutation.mockResolvedValueOnce({ state: "saved", receipt: settled.receipt });
    expect(await add(true)).toEqual({ artifactId: "made", replayed: true });
    expect(createImportedArtifact).toHaveBeenCalledTimes(1);

    convexMutation.mockResolvedValueOnce({ state: "saved", receipt: settled.receipt }).mockResolvedValueOnce({ state: "new", editId: "e2", executionId: "x" });
    expect(await add(false)).toMatchObject({ replayed: false });
    expect(createImportedArtifact).toHaveBeenCalledTimes(2);
  });

  it("says so when it can't be read, and the same file can be tried again", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 403 })));
    convexMutation.mockResolvedValueOnce({ state: "new", editId: "e", executionId: "x" }).mockResolvedValueOnce({ landed: false });
    await expect(addChatFile({ file: { download_url: from, file_id: "f" }, grantId: "g", assistantName: "ChatGPT", signal: never, stillThere: async () => true })).rejects.toThrow("ASSISTANT_FILE_GONE");
    expect(convexMutation).toHaveBeenLastCalledWith("assistantGrants:settleEdit", expect.objectContaining({ saved: false }));
  });
});

describe("a picture in a document", () => {
  const picture = { src: "/api/spectra/assets/content?assetId=a1", assetId: "a1", mediaType: "image/png", ...pictureSize(1200, 600), alt: "A supply curve" };

  it("goes below the passage named, with its caption, and leaves the rest alone", () => {
    const content = documentFromMarkdown("# Tax\n\nBuyers pay more.\n\nSellers keep less.", null);
    const [, buyers] = documentRegions(content);
    const placed = placePicture(content, picture, { region: buyers!.region, caption: "Figure 1" });
    if (!placed.ok) throw new Error(placed.reason);
    const after = documentRegions(placed.content);
    expect(after).toHaveLength(5);
    expect(after[1]).toEqual(buyers);
    expect(after[3]!.text).toBe("Figure 1");
    expect(after[4]!.text).toBe("Sellers keep less.");
    expect(showsPicture(placed.content, "a1")).toBe(true);
    expect(showsPicture(content, "a1")).toBe(false);
    expect(placePicture(content, picture, { region: "gone" })).toMatchObject({ ok: false, reason: "missing" });
  });

  it("is no wider than the text and keeps its shape", () => {
    const { widthEmu, heightEmu } = pictureSize(6000, 3000);
    expect(widthEmu / heightEmu).toBeCloseTo(2, 2);
    expect(pictureSize(100, 50)).toEqual({ widthEmu: 952_500, heightEmu: 476_250 });
  });

  it("has to be a picture", async () => {
    expect(await readyPicture(PIXEL)).toMatchObject({ mediaType: "image/png", width: 1, height: 1 });
    await expect(readyPicture(Buffer.from("not a picture"))).rejects.toThrow("ASSISTANT_FILE_NOT_PICTURE");
  });
});

describe("the skill", () => {
  it("is one a host accepts", async () => {
    await expect(spectraSkill()).resolves.toBeTruthy();
    expect(SKILL.startsWith(`---\nname: ${SKILL_NAME}\ndescription: "`)).toBe(true);
    expect(SKILL.split("\n---\n")).toHaveLength(2);
  });
});
