import { textEmbedIds, withTextEmbeds } from "../../../../shared/text-embeds";
import { lonePictures } from "./office-pictures";
import type { LoadedWork } from "./paper-load";
import { escapeHtml } from "./plain-html";

/*
 * The embeds in a quiz's or a deck's words, for the files of other programs:
 * a picture of what each one shows where a file takes pictures, and left out,
 * with a word about it, where a file is only words.
 */

type Shown = { name: string; bytes: Uint8Array; width: number; alt: string };

/** Each embed as pictures, by its id. */
export async function embedPictures(work: LoadedWork): Promise<ReadonlyMap<string, Shown[]>> {
  const drawn = await lonePictures(work, textEmbedIds(work.content).map((embedId) => ({ key: embedId, embedId })));
  let made = 0;
  return new Map([...drawn].map(([embedId, pictures]) => {
    const source = work.embeds.get(embedId)?.embed.source;
    const alt = (source && "title" in source && source.title) || "An embedded artifact";
    return [embedId, pictures.map(({ bytes, width }) => ({ name: `embed-${(made += 1)}.png`, bytes, width, alt }))];
  }));
}

/** An embed in a page's HTML: its pictures, each where `address` says it is kept. */
export const embedHtml = (pictures: readonly Shown[], address: (picture: Shown) => string) =>
  pictures.map((picture) => `<p><img src="${escapeHtml(address(picture))}" alt="${escapeHtml(picture.alt)}" width="${Math.round(picture.width)}"></p>`).join("");

/** The same work with no embeds, for a file that holds only words. */
export function onlyWords(work: LoadedWork, why: string): LoadedWork {
  const ids = textEmbedIds(work.content);
  if (!ids.length) return work;
  for (const id of ids) work.notes.add("an embed", "embeds", `left out, as ${why}`, id);
  return { ...work, content: withTextEmbeds(work.content, new Map(ids.map((id) => [id, null]))) };
}
