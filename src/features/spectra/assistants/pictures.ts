/*
 * A chat writes a picture it holds as a path in its own workspace, which
 * nothing outside the chat can open. The path is left out of what is saved,
 * and the assistant is told how the picture really gets there.
 */

const IN_THE_CHAT = /^(?:(?:sandbox|file|blob|attachment|cid):|\/?(?:mnt|tmp|home|workspace)\/|(?:\.\/)?[^/:?#]+\.(?:png|jpe?g|webp|gif|heic|svg)$)/i;
const PICTURE = /!\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"\n]*")?\s*\)/g;
/** The fields that hold Markdown. */
const WORDS = new Set(["markdown", "text"]);

/** What was sent with those paths left out, and what each showed. */
export function withoutChatPictures<T>(given: T): { given: T; left: string[] } {
  const left: string[] = [];
  const clean = (text: string) => {
    const before = left.length;
    const without = text.replace(PICTURE, (whole, alt: string, address: string) => {
      if (!IN_THE_CHAT.test(address)) return whole;
      left.push(alt.trim() || "picture");
      return "";
    });
    return left.length > before ? without.replace(/\n{3,}/g, "\n\n") : text;
  };
  const walk = (value: unknown, key = ""): unknown => {
    if (typeof value === "string") return WORDS.has(key) ? clean(value) : value;
    if (Array.isArray(value)) return value.map((item) => walk(item, key));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, walk(inner, name)]));
    return value;
  };
  return { given: walk(given) as T, left };
}

export function picturesLeft(left: readonly string[], takesFiles: boolean) {
  if (!left.length) return "";
  const names = left.map((name) => `"${name}"`).join(", ");
  const them = left.length === 1 ? "it" : "them";
  return `Not in the document yet: ${names}. A path from this chat can't be opened outside it. ${takesFiles ? `Put ${them} in with add_picture, which takes the file itself.` : `The user can paste ${them} into the document.`}`;
}
