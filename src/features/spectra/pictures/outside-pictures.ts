import { markdownPictures } from "../rich-content/markdown";

/*
 * Pictures from outside Spectra, and who chose their address.
 *
 * A picture loads the moment it is shown, and its address reaches whoever
 * keeps it. Words hidden in an email, a file or a web page can ask the AI to
 * write what it read into such an address, and the page would send it without
 * a press. So an address the AI wrote loads by itself only when it was given
 * to it as it stands: a web search found it, the person wrote it, or it
 * already was in what the AI read.
 */

const HERE = "https://spectra.invalid";

/** The full address of a picture kept outside Spectra, or null for one of ours, one inside the words, or none at all. */
export function outsideAddress(value: string, here = HERE): string | null {
  try {
    const url = new URL(value.trim().replace(/&amp;/g, "&"), here);
    return /^https?:$/.test(url.protocol) && url.origin !== new URL(here).origin ? url.href : null;
  } catch {
    return null;
  }
}

/** Any tag but a link, which waits for a press, and what in it loads by itself. */
const TAG = /<(?!a[\s>])[a-z][\w:-]*\s[^>]*/gi;
const LOADS = /\b(?:src|srcset|href|poster|data|background)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const PAINTS = /url\(\s*['"]?([^'")]+)/gi;
/** Fields of an artifact's content that name a picture. */
const PICTURE_FIELD = /^(?:src|image|imageUrl|picture|pictureUrl|poster|thumbnail|background|backgroundImage)$/i;
const PICTURE_KIND = /^(?:image|picture|media)$/i;

function inWords(words: string, found: (address: string) => void) {
  if (!/https?:|\/\/|\/\\/i.test(words)) return;
  for (const address of markdownPictures(words)) found(address);
  for (const [tag] of words.matchAll(TAG))
    for (const match of tag.matchAll(LOADS))
      // A srcset names several, each with its size after it.
      for (const part of (match[1] ?? match[2] ?? match[3] ?? "").split(/,\s+/)) found(part.trim().split(/\s+/)[0] ?? "");
  for (const match of words.matchAll(PAINTS)) found(match[1]!);
}

/** The addresses of every outside picture in a value: words, or an artifact's content. */
export function outsidePictures(value: unknown): Set<string> {
  const addresses = new Set<string>();
  const add = (address: string) => {
    const outside = outsideAddress(address);
    if (outside) addresses.add(outside);
  };
  const walk = (inner: unknown, key: string, picture: boolean) => {
    if (typeof inner === "string") {
      if (PICTURE_FIELD.test(key) || (picture && /^url$/i.test(key))) add(inner);
      inWords(inner, add);
    } else if (Array.isArray(inner)) for (const item of inner) walk(item, key, picture);
    else if (inner && typeof inner === "object") {
      const { type, kind, op } = inner as { type?: unknown; kind?: unknown; op?: unknown };
      const isPicture = picture || [type, kind, op].some((word) => typeof word === "string" && PICTURE_KIND.test(word));
      for (const [name, field] of Object.entries(inner)) walk(field, name, isPicture);
    }
  };
  walk(value, "", false);
  return addresses;
}

type Said = { role: string; content?: unknown; tool_calls?: ReadonlyArray<{ function: { arguments: string } }> };

/** A call's arguments as plain words: written with escapes, an address would not be recognised. */
function plainArguments(raw: string) {
  try {
    return JSON.stringify(JSON.parse(raw));
  } catch {
    return raw;
  }
}

/** As a person would write it: "bird%20song" is "bird song". */
function readable(address: string) {
  try {
    return decodeURI(address);
  } catch {
    return address;
  }
}

/**
 * Whether an address was given to the AI, not made up by it: the first to
 * name it in the conversation was the person or something that was read. One
 * the AI named first stays its own, also when a tool repeats it later.
 */
export function pictureWasGiven(address: string, messages: readonly Said[]): boolean {
  const written = new Set([address, readable(address)]);
  const names = (words: string) => [words, words.replace(/&amp;/g, "&")].some((each) => [...written].some((form) => each.includes(form)));
  for (const message of messages) {
    const words = typeof message.content === "string" ? message.content : message.content ? JSON.stringify(message.content) : "";
    if (message.role === "assistant") {
      if (names(words) || message.tool_calls?.some((call) => names(plainArguments(call.function.arguments)))) return false;
    } else if (names(words)) return true;
  }
  return false;
}

/** The outside pictures an edit adds whose address nobody gave the AI. */
export function madeUpPictures(before: unknown, after: unknown, given: (address: string) => boolean): string[] {
  const added = outsidePictures(after);
  if (!added.size) return [];
  const had = outsidePictures(before);
  return [...added].filter((address) => !had.has(address) && !given(address));
}

/** Said to the AI without the address, so that repeating it doesn't make it one it was given. */
export const MADE_UP_PICTURE =
  "a picture's address has to be exactly one that web_search gave, the user wrote, or something you read already shows. Nothing was changed: leave that picture out, or search for one and copy its address as it stands.";
