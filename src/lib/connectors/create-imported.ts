import { inlineContentFitsNesting } from "../../../shared/convex-nesting.mjs";
import { MAX_INLINE_CONTENT_BYTES } from "../../../shared/durable-content";
import { encodeArtifactContentForStorage } from "../../../shared/sheet-cells";
import { convexMutation, storeArtifactContent } from "../convex-server";

type CreateArgs = {
  blueprintKey: string;
  title: string;
  content: unknown;
  tags?: string[];
  source?: string;
  contextSummary?: string;
  parentNodeId?: string;
};

/** Words a search finds the work by, the way Convex indexes a work it holds inline. */
function textIndexOf(title: string, tags: string[] | undefined, content: unknown) {
  const text = JSON.stringify(content ?? "").replace(/[{}[\]",:]/g, " ").replace(/\s+/g, " ");
  return [title, ...(tags ?? []), text].filter(Boolean).join("\n").slice(0, 4000);
}

/**
 * A work made from a connected file. Most fit in their row; a long or deeply
 * nested one (lists inside lists, a big table) is made empty first and its
 * content follows as a stored payload, so nothing a provider sends is refused.
 * `bind`: the content once the work has an id to name (its pictures are read
 * from the file kept for it); the work already shows in the Library meanwhile.
 */
export async function createImportedArtifact(
  args: CreateArgs,
  bind?: (artifactId: string) => Promise<unknown>,
): Promise<{ artifactId: string }> {
  const content = encodeArtifactContentForStorage(args.blueprintKey, args.content);
  const fits = Buffer.byteLength(JSON.stringify(content)) <= MAX_INLINE_CONTENT_BYTES && inlineContentFitsNesting(content);
  const { content: _content, ...rest } = args;
  const created = await convexMutation<Record<string, unknown>, { artifactId: string }>("spectraArtifacts:create", {
    ...rest,
    ...(fits ? { content } : {}),
  });
  const bound = bind ? encodeArtifactContentForStorage(args.blueprintKey, await bind(created.artifactId)) : content;
  if (fits && (!bind || JSON.stringify(bound) === JSON.stringify(content))) return created;
  const stored = fits && Buffer.byteLength(JSON.stringify(bound)) <= MAX_INLINE_CONTENT_BYTES && inlineContentFitsNesting(bound)
    ? bound
    : await storeArtifactContent(created.artifactId, bound);
  await convexMutation("spectraArtifacts:adoptImportedContent", {
    artifactId: created.artifactId,
    content: stored,
    textIndex: textIndexOf(args.title, args.tags, args.content),
  });
  return created;
}
