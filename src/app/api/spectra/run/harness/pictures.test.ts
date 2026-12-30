import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ readChatFile: vi.fn(async (): Promise<unknown> => ({ bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), name: "photo.png", mediaType: "image/png" })), fetchPublicPicture: vi.fn(), storePicture: vi.fn(async () => "asset-1"), readInboxFile: vi.fn(async (): Promise<unknown> => null), query: vi.fn(async () => ({ sources: [] })), ownGitHub: vi.fn(async () => { throw new Error("CONNECTION_NOT_FOUND"); }) }));
vi.mock("server-only", () => ({}));
vi.mock("@/features/spectra/sources/research/full-source", () => ({ fetchPublicPicture: mocks.fetchPublicPicture }));
vi.mock("@/features/spectra/assistants/files", () => ({
  readyPicture: vi.fn(async (bytes: Buffer) => ({ bytes, mediaType: "image/png", width: 10, height: 5 })),
  CHAT_FILE: "chat:",
  readChatFile: mocks.readChatFile,
  pictureSize: () => ({ widthEmu: 95_250, heightEmu: 47_625 }),
  storePicture: mocks.storePicture,
}));
vi.mock("@/features/spectra/lenses/asset-resolver-server", () => ({ resolveArtifactAssetBytes: vi.fn() }));
vi.mock("@/features/spectra/lenses/native-payload-server", () => ({ ensureImportedNativePayload: vi.fn(async () => undefined), fetchVerifiedNativePayload: vi.fn(async () => { throw new Error("NATIVE_PAYLOAD_UNAVAILABLE"); }) }));
vi.mock("@/lib/connectors/gateway", () => ({ connectorGateway: vi.fn() }));
vi.mock("@/lib/connectors/github/api", () => ({ ownGitHub: mocks.ownGitHub, readPathBytes: vi.fn() }));
vi.mock("@/lib/connectors/google/api", () => ({ googleClient: vi.fn() }));
vi.mock("@/lib/connectors/microsoft/api", () => ({ graphClient: vi.fn() }));
vi.mock("./mail-command", () => ({ readInboxFile: mocks.readInboxFile }));
vi.mock("./io", () => ({ query: mocks.query }));

import { bringPicture, cloudAddress, heldPicture, picturesHeld, type PictureFinds } from "./pictures";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const finds = (over: Partial<PictureFinds> = {}): PictureFinds => ({ artifact: async () => null, stored: async () => null, attachment: async () => ({ file: null, names: [] }), accountId: async () => "me", ...over });
const bring = (from: string, more: object = {}, found = finds()) => bringPicture({ artifactId: "w", from, alt: "x", ...more }, found, "clerk", new AbortController().signal);

beforeEach(() => vi.clearAllMocks());

describe("a picture in a chat with ChatGPT", () => {
  it("is read from there, only when that chat is the one asking", async () => {
    await expect(bring("chat:https://files.example/p", {}, finds({ outsideChat: true }))).resolves.toMatchObject({ assetId: "asset-1", name: "photo.png" });
    expect(mocks.readChatFile).toHaveBeenCalledWith(expect.objectContaining({ download_url: "https://files.example/p" }), expect.anything());
    mocks.readChatFile.mockRejectedValueOnce(new Error("ASSISTANT_FILE_REFUSED: Spectra can only take files that were put in this chat."));
    await expect(bring("chat:https://evil.test/p", {}, finds({ outsideChat: true }))).rejects.toThrow(/^Spectra can only take/);
    await expect(bring("chat:https://files.example/p")).rejects.toThrow(/nothing here has the id/);
  });
});

describe("an address on the web", () => {
  it("is never asked for when the AI made it up", async () => {
    await expect(bring("https://evil.test/p.png?mail=secret", { given: () => false })).rejects.toThrow(/address/);
    expect(mocks.fetchPublicPicture).not.toHaveBeenCalled();
    expect(mocks.storePicture).not.toHaveBeenCalled();
  });

  it("is copied when it was given, and says where it came from", async () => {
    mocks.fetchPublicPicture.mockResolvedValue(PNG);
    await expect(bring("https://site.test/etna.png", { given: () => true })).resolves.toMatchObject({ assetId: "asset-1", web: "https://site.test/etna.png", name: "etna.png" });
  });

  it("says in words when it is a page, and when a drive can't be opened", async () => {
    mocks.fetchPublicPicture.mockRejectedValue(new Error("SOURCE_NOT_PICTURE"));
    await expect(bring("https://site.test/etna")).rejects.toThrow(/a page, not a picture/);
    await expect(bring("https://drive.google.com/file/d/1234567890abc/view")).rejects.toThrow(/Google Drive/);
  });
});

it("tells a file still on a computer, a file that is no picture and an unknown id apart", async () => {
  await expect(bring("lib", {}, finds({ stored: async () => ({ id: "lib", title: "Etna", format: "png" }) }))).rejects.toThrow(/kept on their computer/);
  mocks.readInboxFile.mockResolvedValue({ bytes: new TextEncoder().encode("%PDF-1.7"), name: "task.pdf" });
  await expect(bring("mail")).rejects.toThrow(/isn't a picture.*insert_reference/);
  mocks.readInboxFile.mockResolvedValue(null);
  await expect(bring("nope", {}, finds({ attachment: async () => ({ file: null, names: ["a.png"] }) }))).rejects.toThrow(/"nope".*"a.png"/);
});

it("takes nothing from email or a connected drive where the person turned reading off", async () => {
  await expect(bring("mail-1", { closed: ["mail"] })).rejects.toThrow(/turned off reading Mail/);
  expect(mocks.readInboxFile).not.toHaveBeenCalled();
  for (const link of ["https://drive.google.com/file/d/1234567890abc/view", "https://1drv.ms/i/s!abc"])
    await expect(bring(link, { closed: ["connections"], given: () => true })).rejects.toThrow(/turned off reading Connections/);
  // A public address on GitHub is the web; only their own account stays out of it.
  mocks.fetchPublicPicture.mockResolvedValue(PNG);
  await expect(bring("https://github.com/a/b/blob/main/x.png", { closed: ["connections"], given: () => true })).resolves.toMatchObject({ web: expect.any(String) });
  expect(mocks.query).not.toHaveBeenCalled();
  expect(mocks.ownGitHub).not.toHaveBeenCalled();
});

it("knows a link to a file in Drive, OneDrive and GitHub", () => {
  expect(cloudAddress("https://drive.google.com/file/d/1AbCdEfGhIjK/view?usp=sharing")).toEqual({ at: "google", fileId: "1AbCdEfGhIjK" });
  expect(cloudAddress("https://drive.google.com/open?id=1AbCdEfGhIjK")).toEqual({ at: "google", fileId: "1AbCdEfGhIjK" });
  expect(cloudAddress("https://school-my.sharepoint.com/:i:/g/personal/a/Ec1")).toMatchObject({ at: "microsoft" });
  expect(cloudAddress("https://github.com/me/repo/blob/main/docs/a%20b.png")).toEqual({ at: "github", repository: "me/repo", ref: "main", path: "docs/a b.png" });
  expect(cloudAddress("https://raw.githubusercontent.com/me/repo/main/a.png")).toEqual({ at: "github", repository: "me/repo", ref: "main", path: "a.png" });
  for (const other of ["https://github.com/me/repo", "https://evil.test/drive.google.com/file/d/1AbCdEfGhIjK", "http://drive.google.com/open?id=1AbCdEfGhIjK", "nothing"]) expect(cloudAddress(other)).toBeNull();
});

describe("the pictures inside an artifact", () => {
  const image = (assetId: string, alt: string) => ({ type: "image", attrs: { assetId, alt } });
  it("are found once each in documents, slides, boards and Office files", () => {
    const document = { tiptap: { type: "doc", content: [{ type: "paragraph", content: [image("a", "Etna")] }] }, blocks: [{ content: [image("a", "Etna")] }] };
    expect(picturesHeld(document)).toEqual([{ name: "Etna", assetId: "a" }]);
    expect(picturesHeld({ slides: [{ objects: [{ type: "image", altText: "Map", content: { assetId: "b" } }, { type: "image", content: { nativeMediaPart: "/ppt/media/image1.png", name: "Logo" } }] }] })).toEqual([{ name: "Map", assetId: "b" }, { name: "Logo", part: "/ppt/media/image1.png" }]);
    expect(picturesHeld({ nodes: [{ type: "image", semanticLabel: "Cell", content: { assetId: "c" } }] })).toEqual([{ name: "Cell", assetId: "c" }]);
  });

  it("are chosen by words or number, and listed when it isn't clear which", () => {
    const held = [{ name: "Etna", assetId: "a" }, { name: "Map of Sicily", assetId: "b" }];
    expect(heldPicture(held, "2", "T").assetId).toBe("b");
    expect(heldPicture(held, "sicily", "T").assetId).toBe("b");
    expect(() => heldPicture(held, undefined, "T")).toThrow(/1 "Etna", 2 "Map of Sicily"/);
    expect(() => heldPicture([], undefined, "T")).toThrow(/insert_reference/);
  });
});
