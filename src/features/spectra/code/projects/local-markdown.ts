import type { SpectraRichContentAst } from "../../rich-content";

/*
 * What an agent writes can come from anything it read, so a page that drew
 * its pictures would let a file in the project send the project's words out in
 * a picture's address. Here nothing is fetched: a picture is a link to press,
 * and a figure or an embed is its plain text.
 */

type Node = { type?: string } & Record<string, unknown>;

const seen = new WeakMap<object, unknown>();
const link = (url: unknown, alt: unknown) => ({ type: "link", href: String(url ?? ""), content: [{ type: "text", text: String(alt || url || "Picture") }] });

function local(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const known = seen.get(value);
  if (known) return known;
  let made: unknown;
  if (Array.isArray(value)) made = value.map(local);
  else {
    const node = value as Node;
    const { id, raw, complete } = node;
    if (node.type === "image") made = link(node.url, node.alt);
    else if (node.type === "media") made = { type: "paragraph", id, raw, complete, content: [link(node.url, node.alt)] };
    else if (node.type === "embed") made = { type: "paragraph", id, raw, complete, content: [{ type: "text", text: String(node.label ?? raw ?? "") }] };
    else if (node.type === "reference" || node.type === "citation") made = { type: "text", text: String(node.label ?? node.workId ?? node.sourceId ?? "") };
    else {
      made = Object.fromEntries(Object.entries(node).filter(([key]) => key !== "figure").map(([key, inner]) => [key, local(inner)]));
    }
  }
  // Kept by what it was made from, so a block that didn't change stays the same block while the rest is written.
  seen.set(value, made);
  return made;
}

export const localOnly = (ast: SpectraRichContentAst): SpectraRichContentAst => ({ ...ast, blocks: ast.blocks.map(local) as SpectraRichContentAst["blocks"] });
