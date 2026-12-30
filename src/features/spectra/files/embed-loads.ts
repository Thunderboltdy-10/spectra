import { getArtifactAssets, getSpectraArtifact, getSpectraArtifactEmbed, type SpectraArtifactAsset, type SpectraArtifactEmbed } from "../data/api";
import { readDeviceWork } from "../bridge/device-works";
import { stackedEmbedIds } from "../editor/reference-stack";
import { whereKept } from "../components/kept-on-words";
import { linkedWorkId, slideEmbedId } from "./slide-embeds";
import { TEXT_HOLDS_EMBEDS, textEmbedIds } from "../../../../shared/text-embeds";
import { embedPart, type EmbedPart } from "./embed-part";

/*
 * Embeds read whole before anything is drawn: the work each one shows, its
 * pictures, and the embeds inside it. On the page an embed fetches itself when
 * it is scrolled to; a file has no such moment.
 */

type Json = Record<string, unknown>;
export type ReadyEmbed = {
  embed: SpectraArtifactEmbed;
  content: Json;
  part: EmbedPart;
  assets: SpectraArtifactAsset[];
  /** Why nothing of it can be shown, in the reader's words. */
  missing?: string;
};
export type ReadyEmbeds = ReadonlyMap<string, ReadyEmbed>;

const record = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown) => (Array.isArray(value) ? value : []);

/** How deep embeds inside embeds are followed; deeper ones are named, not drawn. */
const DEEPEST = 3;
/** Read a few at a time: a page of fifty embeds must not ask for fifty works at once. */
const AT_ONCE = 6;

/** The ids of the embeds a work holds, in any of the ways a type holds them. */
export function embedIdsIn(kind: string, content: unknown): string[] {
  const value = record(content);
  const found: string[] = [];
  const inNodes = (node: unknown): void => {
    const at = record(node);
    if (at.type === "spectraReference") found.push(...stackedEmbedIds(record(at.attrs)));
    // A document's stored blocks keep the reference beside the block.
    if (at.reference) found.push(...stackedEmbedIds(record(at.reference)));
    list(at.content).forEach(inNodes);
  };
  if (kind === "document") {
    // The editor's own shape, or the blocks a stored document is kept as.
    if (value.type === "doc") inNodes(value);
    else if (record(value.tiptap).type === "doc") inNodes(value.tiptap);
    else inNodes({ content: value.blocks });
  } else if (kind === "whiteboard") {
    for (const node of list(value.nodes)) if (record(node).type === "embed") found.push(String(record(record(node).content).embedId ?? ""));
  } else if (kind === "presentation") {
    for (const slide of list(value.slides))
      for (const object of list(record(slide).objects)) found.push(slideEmbedId(object) ?? "");
  } else if (TEXT_HOLDS_EMBEDS.has(kind)) found.push(...textEmbedIds(content));
  return [...new Set(found.filter(Boolean))];
}

const GONE: Partial<Record<SpectraArtifactEmbed["state"], string>> = {
  no_access: "It belongs to someone who hasn't shared it with you.",
  deleted: "The artifact was deleted.",
  version_unavailable: "The saved version it showed is missing.",
  removed: "It is no longer linked to its artifact.",
};

/** A work linked to a slide has no embed of its own: it is read as one that shows its start. */
async function readLinked(embedId: string, artifactId: string): Promise<ReadyEmbed | null> {
  const [{ artifact }, assets] = await Promise.all([getSpectraArtifact(artifactId), getArtifactAssets(artifactId).then((found) => found.assets, () => [])]);
  const embed = {
    embedId, state: "ready", versionPolicy: "live", mode: "expanded", interaction: "read",
    source: { artifactId, blueprintKey: artifact.blueprintKey, title: artifact.title, nativeFormat: artifact.nativeFormat, updatedAt: artifact.updatedAt },
  } as unknown as SpectraArtifactEmbed;
  const content = record(artifact.content);
  return { embed, content, part: embedPart(embed, content), assets };
}

async function readOne(embedId: string): Promise<ReadyEmbed | null> {
  const linked = linkedWorkId(embedId);
  if (linked) return readLinked(embedId, linked);
  const { embed } = await getSpectraArtifactEmbed(embedId);
  if (!embed) return null;
  const nothing = (missing: string): ReadyEmbed => ({ embed, content: {}, part: { sections: [], stepped: 0 }, assets: [], missing });
  const source = embed.source;
  if (embed.state !== "ready" || !source) return nothing(GONE[embed.state] ?? "It can't be read right now.");
  let content = record(source.snapshot?.content);
  if (embed.versionPolicy === "live") {
    // A work kept on a computer has only its name here; the rest comes from there.
    if (embed.keptOn?.owner) return nothing(`It is kept on ${whereKept(embed.keptOn)}.`);
    if (source.storageHome === "device") {
      const row = await readDeviceWork(source.artifactId).catch(() => null);
      if (!row || row.content === undefined || row.content === null) return nothing(`It is kept on ${whereKept(embed.keptOn ?? {})}, which didn't answer.`);
      content = record(row.content);
    } else if (!Object.keys(content).length || (source.blueprintKey === "document" && !list(content.blocks).length && !content.tiptap)) {
      const whole = await getSpectraArtifact(source.artifactId).catch(() => null);
      if (!whole) return nothing("It couldn't be read. Try again in a moment.");
      content = record(whole.artifact.content);
    }
  }
  const pictures = ["presentation", "flashcard_deck", "quiz", "whiteboard", "document"].includes(source.blueprintKey);
  const assets = pictures ? await getArtifactAssets(source.artifactId).then((found) => found.assets, () => []) : [];
  return { embed, content, part: embedPart(embed, content), assets };
}

/** Every embed a work shows, and those inside them, each read once. */
export async function loadEmbeds(kind: string, content: unknown, read: (embedId: string) => Promise<ReadyEmbed | null> = readOne): Promise<ReadyEmbeds> {
  const ready = new Map<string, ReadyEmbed>();
  let wanted = embedIdsIn(kind, content);
  for (let depth = 0; depth < DEEPEST && wanted.length; depth += 1) {
    const next: string[] = [];
    for (let at = 0; at < wanted.length; at += AT_ONCE)
      await Promise.all(wanted.slice(at, at + AT_ONCE).map(async (embedId) => {
        const found = await read(embedId).catch(() => null);
        if (!found) return;
        ready.set(embedId, found);
        next.push(...embedIdsIn(found.embed.source?.blueprintKey ?? "", found.content));
      }));
    wanted = [...new Set(next)].filter((embedId) => !ready.has(embedId));
  }
  return ready;
}
