import { TAKES_PICTURES, placePicture, type PicturePlace } from "../../../pictures/place-picture";
import { outsideAddress } from "../../../pictures/outside-pictures";
import { canSuggestIn } from "../../../../../../shared/suggested-edits";
import type { BroughtPicture } from "../backend";
import { ToolInputError, type HarnessContentPart, type HarnessTool } from "../types";
import { suggestEdit, typeName } from "./artifacts";
import { errorText, optionalString, plural, rememberTitle, requireString, titled, type HarnessSession } from "./shared";
import { lookedAt } from "./looked";

type Placed = { from: string; picture?: string; alt: string; place: PicturePlace };
type PictureArgs = { id: string; pictures: Placed[] };

const MOST_AT_ONCE = 12;
const LOADING = 4;

function parsePicture(entry: unknown): Placed {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new ToolInputError('pictures is a list such as [{"from": "...", "alt": "..."}].');
  const raw = entry as Record<string, unknown>;
  const words = (key: string, most: number) => optionalString(raw, key, most)?.trim() || undefined;
  const number = (key: string) => (typeof raw[key] === "number" && Number.isFinite(raw[key]) ? Math.round(raw[key] as number) : undefined);
  const named = (key: string) => (typeof raw[key] === "number" ? String(raw[key]) : words(key, 200));
  const place = {
    after: words("after", 200), before: words("before", 200), at: raw.at === "start" || raw.at === "end" ? raw.at : undefined,
    slide: named("slide"), page: named("page"), near: words("near", 200), x: number("x"), y: number("y"), width: number("width"),
    beside: raw.beside === "left" || raw.beside === "right" ? raw.beside : undefined, caption: words("caption", 300),
  };
  if (place.after && place.before) throw new ToolInputError("Give after or before, not both.");
  if ((place.x === undefined) !== (place.y === undefined)) throw new ToolInputError("Give both x and y, or neither.");
  return {
    from: requireString(raw, "from", 2_048).trim(),
    ...(named("picture") ? { picture: named("picture") } : {}),
    alt: requireString(raw, "alt", 400).trim(),
    place: Object.fromEntries(Object.entries(place).filter(([, value]) => value !== undefined)),
  };
}

/** A site keeps its pictures under a name of their own (upload.wikimedia.org): the end says whose they are. */
export function siteName(host: string) {
  const parts = host.split(".");
  return parts.slice(/^(?:co|com|org|net|ac|gov|edu)$/.test(parts.at(-2) ?? "") && parts.at(-1)!.length === 2 ? -3 : -2).join(".");
}

/** "File:Mount Etna 2002.jpg - Wikimedia Commons" as a person would write it. */
export const pageName = (title: string) => title.replace(/^File:(.+?)\.[a-z]{3,4}(?:\s+[-–—|]\s+(.+))?$/i, (_, name: string, site?: string) => (site ? `${name}, ${site}` : name)).slice(0, 160);

const decoded = (address: string) => { try { return decodeURI(address); } catch { return address; } };

/** Whose picture it is, for the line under it: the page a search found it on, or the site it was copied from. */
function creditOf(session: HarnessSession, { web }: BroughtPicture) {
  if (!web) return undefined;
  const page = session.webPages.find(({ names }) => names.includes(web) || names.includes(decoded(web)));
  return page ? { title: pageName(page.title), url: page.url } : { title: siteName(new URL(web).hostname), url: web };
}

/**
 * Puts pictures into a document, a deck or a board from wherever the person
 * has them. Each is copied into the artifact, so nothing in it depends on
 * where it came from.
 */
export function addPictureTool(session: HarnessSession): HarnessTool<PictureArgs> {
  return {
    name: "add_picture",
    description: [
      "Put one or more pictures into an existing document, presentation or whiteboard. Each is copied into it, and one from the web gets its source under it by itself.",
      `from is where the picture is: the id of a Library file (also one synced from a computer, Drive or OneDrive), of something attached here or made by run_python; the id of an artifact or an email, with picture saying which one in it; a link to a file in the user's Google Drive, OneDrive or GitHub; or a web address exactly as web_search gave it or the user wrote it.`,
      "Say where it goes: in a document after or before a heading or a few quoted words, on a slide by slide (it finds free room, or give x and y), on a board near something or at x and y. To show a live slide, graph, table, card or page of an artifact, use insert_reference instead.",
    ].join("\n"),
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "The artifact the pictures go into." },
        pictures: {
          type: "array",
          items: {
            type: "object",
            properties: {
              from: { type: "string" },
              picture: { type: "string", description: "Which one, where from holds several: a file's name, or a picture's description or number." },
              alt: { type: "string", description: "What it shows, for someone who can't see it." },
              caption: { type: "string", description: "Words under it, only when they help. The source of a web picture is added by itself." },
              after: { type: "string", description: "Document: a heading (end of its section) or a few words quoted from a paragraph (right below it)." },
              before: { type: "string", description: "Document: just above this heading or paragraph." },
              at: { type: "string", enum: ["start", "end"] },
              beside: { type: "string", enum: ["left", "right"], description: "Document: the text flows past it on the other side." },
              slide: { type: "string", description: "Its number, title or id." },
              page: { type: "string", description: "Board: the page, by name or number." },
              near: { type: "string", description: "Board: what it goes beside, by key or words." },
              x: { type: "number" },
              y: { type: "number" },
              width: { type: "number", description: "Document: percent of the text's width. Slide: 1000 is the whole slide. Board: board units. Its height follows." },
            },
            required: ["from", "alt"],
            additionalProperties: false,
          },
        },
      },
      required: ["id", "pictures"],
      additionalProperties: false,
    },
    effect: "write",
    targets: (args) => [args.id],
    shows: (args) => args.id,
    label: (args) => `Adding ${args.pictures.length === 1 ? "a picture" : plural(args.pictures.length, "picture")} to ${titled(session, args.id, "your artifact")}`,
    parse: (raw) => {
      const given = Array.isArray(raw.pictures) ? raw.pictures : [];
      if (!given.length) throw new ToolInputError('pictures is a list such as [{"from": "...", "alt": "..."}].');
      if (given.length > MOST_AT_ONCE) throw new ToolInputError(`At most ${MOST_AT_ONCE} pictures in one call.`);
      return { id: requireString(raw, "id", 200), pictures: given.map(parsePicture) };
    },
    execute: async (args, ctx) => {
      if (!session.backend.bringPicture) return { ok: false, content: "Pictures can't be put into artifacts here." };
      const current = await session.backend.getArtifact(args.id, ctx.signal);
      if (!current) return { ok: false, content: `Nothing the user can open has id "${args.id}". Find it by name with list_library or search.` };
      rememberTitle(session, current.id, current.title, current.type);
      if (!TAKES_PICTURES.has(current.type)) return { ok: false, content: `Pictures go into documents, presentations and whiteboards, not into a ${typeName(current.type)}.` };
      if (!current.canEdit) return { ok: false, content: `*${current.title}* ${current.readOnlyReason ?? "is shared with the user as read-only"}, so nothing can be put in it.` };

      const brought: Array<BroughtPicture | string> = [];
      for (let index = 0; index < args.pictures.length; index += LOADING)
        brought.push(...(await Promise.all(args.pictures.slice(index, index + LOADING).map(async ({ from, picture, alt }) => {
          // Compared as the search named it, however it was written here.
          const address = /^https?:/i.test(from) ? outsideAddress(from) : null;
          return session.backend.bringPicture!({ artifactId: current.id, from: address ?? from, ...(picture ? { picture } : {}), alt, ...(session.closed ? { closed: session.closed } : {}), ...(ctx.given ? { given: (asked) => ctx.given!(asked) || ctx.given!(from) } : {}) }, ctx.signal)
            .catch((error: unknown) => {
              ctx.signal.throwIfAborted();
              return errorText(error);
            });
        }))));

      let content: Record<string, unknown> | null = null;
      const placed: string[] = [];
      const missed: string[] = [];
      const seen: HarnessContentPart[] = [];
      const looks: Array<{ title: string; url: string }> = [];
      args.pictures.forEach(({ alt, place }, index) => {
        const picture = brought[index]!;
        if (typeof picture === "string") return void missed.push(`"${alt}": ${picture}`);
        const credit = creditOf(session, picture);
        const { look: _look, web: _web, ...held } = picture;
        try {
          const next = placePicture(current.type, content ?? current.content, { ...held, ...(credit ? { credit } : {}) }, alt, place);
          content = next.content;
          placed.push(`"${alt}" ${next.where}`);
          if (picture.look) looks.push({ title: alt, url: picture.look });
          if (picture.look) seen.push({ type: "text", text: `"${alt}":` }, { type: "image_url", image_url: { url: picture.look } });
        } catch (error) {
          missed.push(`"${alt}": ${errorText(error)}`);
        }
      });
      const notIn = missed.length ? `Not put in:\n${missed.map((line) => `- ${line}`).join("\n")}` : "";
      if (!content) return { ok: false, content: `Nothing was changed in *${current.title}*. ${notIn}` };

      const summary = `Added ${placed.length === 1 ? "a picture" : plural(placed.length, "picture")}`;
      if (session.suggestEdits && canSuggestIn(current.type) && ![...session.created.values()].includes(current.id)) {
        const waiting = await suggestEdit(session, current, { content, summary, readback: "", problems: [] }, { id: current.id, operations: [] }, ctx.signal);
        return { ...waiting, content: [waiting.content, notIn].filter(Boolean).join("\n") };
      }
      const updated = await session.backend.updateArtifact({ id: current.id, type: current.type, content, read: current.content, toolCallId: ctx.toolCallId, approved: Boolean(ctx.approved) }, ctx.signal);
      if (updated && (!updated.ok || updated.pause)) return updated;
      return {
        ok: true,
        content: [`Saved in *${current.title}*:\n${placed.map((line) => `- ${line}`).join("\n")}`, notIn, seen.length ? "What was put in is shown below: if one isn't what its description says, take it out and look for another." : ""].filter(Boolean).join("\n"),
        ...(seen.length ? { parts: seen, ...(await lookedAt(session.backend, `${summary} to ${current.title}`, looks)) } : {}),
        artifacts: [{ id: current.id, type: current.type, title: current.title, action: "edited", change: summary, ...(updated?.region ? { region: updated.region } : {}) }],
        doneLabel: `${summary} to *${current.title}*`,
      };
    },
  };
}
