import { describe, expect, it } from "vitest";
import { documentSchema } from "@/features/spectra/editor/document-extensions";
import { documentToRegions, hintsFrom, regionsToDocument } from "../connectors/document-lens";
import { mergeRegions, providerRegions, type Region } from "../connectors/regions";
import { blockToRegion, notionPalette, notionShape, richText, type NotionTreeBlock } from "../connectors/notion/lens";
import { writeChildren, type WriteStats } from "../connectors/notion/write";

const id = (n: number) => `${String(n).padStart(8, "0")}-aaaa-bbbb-cccc-dddddddddddd`;
const plain = (n: number) => id(n).replace(/-/g, "");
const text = (content: string, annotations: Record<string, unknown> = {}) => ({
  type: "text", text: { content, link: null }, plain_text: content, annotations: { color: "default", ...annotations },
});
const block = (n: number, type: string, body: Record<string, unknown>, children?: NotionTreeBlock[]): NotionTreeBlock => ({
  object: "block", id: id(n), type, has_children: !!children?.length, [type]: body, ...(children ? { children } : {}),
});
const options = { mediaUrl: (blockId: string) => `/media/${blockId}` };

const page: NotionTreeBlock[] = [
  block(1, "heading_1", { rich_text: [text("Photosynthesis")] }),
  block(2, "paragraph", { rich_text: [text("Plants make "), text("sugar", { bold: true, color: "red" }), text(" from light.")] }),
  block(3, "bulleted_list_item", { rich_text: [text("Light")] }, [block(4, "bulleted_list_item", { rich_text: [text("Photons")] })]),
  block(5, "bulleted_list_item", { rich_text: [text("Water")] }),
  block(6, "to_do", { rich_text: [text("Revise")], checked: true }),
  block(7, "callout", { rich_text: [text("Exam topic")], icon: { type: "emoji", emoji: "💡" } }),
  block(8, "code", { rich_text: [text("print(1)")], language: "python" }),
  block(9, "equation", { expression: "6CO_2 + 6H_2O" }),
  block(10, "divider", {}),
  block(11, "table", { table_width: 2, has_column_header: true }, [
    block(12, "table_row", { cells: [[text("Input")], [text("Output")]] }),
    block(13, "table_row", { cells: [[text("CO2")], [text("O2")]] }),
  ]),
  block(14, "child_page", { title: "Lab notes" }),
  block(15, "paragraph", { rich_text: [text("See "), { type: "mention", plain_text: "@Ana", annotations: {} }] }),
  block(16, "image", { type: "file", file: { url: "https://files.notion/x.png" }, caption: [] }),
  { ...block(17, "bulleted_list_item", { rich_text: [text("Nested notes")] }), has_children: true },
];

const regions = page.map((entry) => blockToRegion(entry, options));

describe("the Notion lens", () => {
  it("reads every kind of block it supports, and keeps the rest read-only", () => {
    expect(regions.map((region) => region.type)).toEqual([
      "heading", "paragraph", "bulleted", "bulleted", "todo", "callout", "code", "equation", "divider", "table", "preserved", "paragraph", "image", "preserved",
    ]);
    expect(regions[1]!.spans).toEqual([{ text: "Plants make " }, { text: "sugar", bold: true, color: "red" }, { text: " from light." }]);
    expect(regions[2]!.children?.[0]).toMatchObject({ id: plain(4), type: "bulleted" });
    expect(regions[5]).toMatchObject({ tone: "tip" });
    expect(regions[11]).toMatchObject({ readOnly: true });
    expect(regions[12]).toMatchObject({ url: `/media/${plain(16)}` });
  });

  it("round-trips a page through Spectra's editor without a difference", () => {
    const doc = regionsToDocument(regions, notionPalette);
    expect(() => documentSchema().nodeFromJSON(doc).check()).not.toThrow();
    const back = documentToRegions(doc, notionPalette, hintsFrom(regions));
    expect(notionShape(back.regions)).toEqual(regions);
  });

  it("keeps Spectra's own node for a block that didn't change", () => {
    const doc = regionsToDocument(regions, notionPalette) as { content: Array<{ attrs?: Record<string, unknown> }> };
    doc.content[1]!.attrs = { ...doc.content[1]!.attrs, textAlign: "center" };
    const current = documentToRegions(doc, notionPalette, hintsFrom(regions));
    const again = regionsToDocument(current.regions, notionPalette, current) as typeof doc;
    expect(again.content[1]!.attrs).toMatchObject({ textAlign: "center" });
  });

  it("splits long text into Notion's 2000-character runs", () => {
    expect(richText([{ text: "x".repeat(4_500) }]).map((item) => item.text!.content.length)).toEqual([2_000, 2_000, 500]);
  });
});

describe("the merge", () => {
  const base: Region[] = [
    { id: "a", type: "paragraph", spans: [{ text: "one" }] },
    { id: "b", type: "paragraph", spans: [{ text: "two" }] },
    { id: "c", type: "paragraph", spans: [{ text: "three" }] },
  ];
  const edit = (regions: Region[], target: string, value: string) =>
    regions.map((region) => (region.id === target ? { ...region, spans: [{ text: value }] } : region));

  it("takes each side's change to a different block", () => {
    const result = mergeRegions(base, edit(base, "a", "ONE"), edit(base, "c", "THREE"));
    expect(result.regions.map((region) => region.spans![0]!.text)).toEqual(["ONE", "two", "THREE"]);
    expect(result.conflicts).toEqual([]);
  });

  it("keeps Notion's version when both changed the same block, and says so", () => {
    const result = mergeRegions(base, edit(base, "b", "spectra"), edit(base, "b", "notion"));
    expect(result.regions[1]!.spans![0]!.text).toBe("notion");
    expect(result.conflicts).toEqual(["b"]);
  });

  it("keeps an edit the other side deleted", () => {
    const result = mergeRegions(base, edit(base, "b", "kept"), base.filter((region) => region.id !== "b"));
    expect(result.regions.map((region) => region.id)).toEqual(["a", "b", "c"]);
  });

  it("puts each side's new blocks after the block they followed", () => {
    const local = [...base.slice(0, 1), { id: "s", type: "paragraph" as const, spans: [{ text: "spectra" }] }, ...base.slice(1)];
    const remote = [...base, { id: "n", type: "paragraph" as const, spans: [{ text: "notion" }] }];
    expect(mergeRegions(base, local, remote).regions.map((region) => region.id)).toEqual(["a", "s", "b", "c", "n"]);
  });

  it("keeps Spectra-only blocks out of what Notion is sent", () => {
    const local = [...base, { id: "v", type: "extension" as const, node: { type: "visual" } }];
    const merged = mergeRegions(base, local, base);
    expect(merged.regions.map((region) => region.id)).toContain("v");
    expect(providerRegions(merged.regions).map((region) => region.id)).toEqual(["a", "b", "c"]);
  });
});

function fakeNotion() {
  const calls: string[] = [];
  let made = 0;
  return {
    calls,
    api: {
      children: async () => [],
      insert: async (parent: string, blocks: unknown[], after: string | null) => {
        calls.push(`insert ${parent} after ${after} ×${blocks.length}`);
        return { results: blocks.map(() => ({ object: "block" as const, id: `new-${(made += 1)}`, type: "paragraph" })) };
      },
      update: async (blockId: string) => {
        calls.push(`update ${blockId}`);
        return {};
      },
      remove: async (blockId: string) => {
        calls.push(`remove ${blockId}`);
        return {};
      },
    },
  };
}

describe("writing to Notion", () => {
  const current: Region[] = [
    { id: "a", type: "paragraph", spans: [{ text: "one" }] },
    { id: "b", type: "paragraph", spans: [{ text: "two" }] },
    { id: "p", type: "preserved", label: "Page" },
    { id: "c", type: "paragraph", spans: [{ text: "three" }] },
  ];

  it("writes only the difference, by block id, and never deletes Notion's own blocks", async () => {
    const notion = fakeNotion();
    const target: Region[] = [
      current[0]!,
      { id: "s", type: "paragraph", spans: [{ text: "new" }] },
      { id: "b", type: "paragraph", spans: [{ text: "TWO" }] },
    ];
    const stats: WriteStats = { calls: 0, ids: new Map() };
    await writeChildren(notion.api, "page", current, target, stats);
    expect(notion.calls).toEqual(["insert page after a ×1", "update b", "remove c"]);
    expect(stats.ids.get("s")).toBe("new1");
  });

  it("turns a type change into a new block", async () => {
    const notion = fakeNotion();
    const target: Region[] = [{ id: "a", type: "heading", level: 2, spans: [{ text: "one" }] }, current[1]!, current[2]!, current[3]!];
    await writeChildren(notion.api, "page", current, target, { calls: 0, ids: new Map() });
    expect(notion.calls).toEqual(["insert page after null ×1", "remove a"]);
  });
});
