import { normalizeWhiteboardContent, type WhiteboardContent } from "../../../whiteboard/model";
import type { BoardRegionInput } from "../backend";
import { ToolInputError, type HarnessTool } from "../types";
import { optionalNumber, optionalString, rememberTitle, requireString, titled, type HarnessSession } from "./shared";
import { lookedAt } from "./looked";

type ViewBoardArgs = { id: string; page?: string; node?: string; region?: BoardRegionInput };

/** Below this, small writing and handwriting are hard to make out. */
const LEGIBLE_SCALE = 0.6;
/** The smallest part worth drawing on its own, in board units. */
const LEAST_SIDE = 60;

function pageOf(board: WhiteboardContent, ref: string | undefined) {
  const pages = board.pages.length ? board.pages : [{ id: board.nodes[0]?.pageId ?? "page", name: "Page 1" }];
  if (!ref) return { page: pages[0]!, index: 0, count: pages.length };
  const index = /^\d+$/.test(ref) ? Number(ref) - 1 : pages.findIndex((page) => page.id === ref || page.name.trim().toLowerCase() === ref.trim().toLowerCase());
  const page = pages[index];
  if (!page) throw new ToolInputError(`page "${ref}" is not on this board; it has ${pages.length} page${pages.length === 1 ? "" : "s"}: ${pages.map((item, at) => `${at + 1}. ${item.name}`).join("; ").slice(0, 600)}.`);
  return { page, index, count: pages.length };
}

function parseRegion(raw: unknown): BoardRegionInput | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new ToolInputError("region must be { x, y, width, height } in board units.");
  const value = raw as Record<string, unknown>;
  const [x, y, width, height] = (["x", "y", "width", "height"] as const).map((key) => optionalNumber(value, key));
  if (x === undefined || y === undefined || width === undefined || height === undefined)
    throw new ToolInputError("region needs x, y, width and height, in board units as the rulers show them.");
  if (width <= 0 || height <= 0) throw new ToolInputError("region width and height must be more than 0.");
  // Too small a part is grown about its centre: past that a zoom only blurs.
  const w = Math.max(LEAST_SIDE, width), h = Math.max(LEAST_SIDE, height);
  return { x: x - (w - width) / 2, y: y - (h - height) / 2, width: w, height: h };
}

const round = (region: BoardRegionInput) =>
  `x ${Math.round(region.x)}, y ${Math.round(region.y)}, width ${Math.round(region.width)}, height ${Math.round(region.height)}`;

/**
 * Looking at a board: a page, or a part of it, drawn as a picture the model
 * sees, ink, highlights, arrows, shapes and printouts as they are on the
 * board. The text read of a board gives words and places; this gives what
 * they look like and everything drawn by hand.
 */
export function viewBoardTool(session: HarnessSession): HarnessTool<ViewBoardArgs> {
  return {
    name: "view_board",
    description:
      "Look at a whiteboard as a picture: a page as the board shows it, handwriting, ink marks, highlights, arrows, shapes, notes and printouts included. read_artifact gives a board's words and positions but not what is drawn by hand; use this whenever ink, a diagram or the layout matters, or to check how something you drew looks. Board coordinates are marked along the top and left edges. For a big page or small writing, look again with region (x, y, width, height in board units, read off those rulers) or node (an object's id) to see that part up close.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "The board's id." },
        page: { type: "string", description: "A page number (1 is the first) or name. The first page when left out." },
        node: { type: "string", description: "An object's id from read_artifact: that object and what is around it, up close." },
        region: {
          type: "object",
          description: "A part of the page in board units, as the rulers show them.",
          properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } },
          required: ["x", "y", "width", "height"],
          additionalProperties: false,
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
    effect: "read",
    shows: (args) => args.id,
    label: (args) => `Looking at ${titled(session, args.id, "the board")}${args.region || args.node ? " up close" : ""}`,
    parse: (raw) => {
      const page = raw.page === undefined || raw.page === null ? undefined : String(raw.page).trim().slice(0, 200) || undefined;
      return {
        id: requireString(raw, "id", 200),
        ...(page ? { page } : {}),
        ...(optionalString(raw, "node", 200) ? { node: optionalString(raw, "node", 200) } : {}),
        ...(parseRegion(raw.region) ? { region: parseRegion(raw.region) } : {}),
      };
    },
    execute: async (args, ctx) => {
      if (!session.backend.viewBoard) return { ok: false, content: "Boards can't be looked at as pictures here; read_artifact gives their words and positions." };
      const current = await session.backend.getArtifact(args.id, ctx.signal);
      if (!current) return { ok: false, content: `Nothing the user can open has id "${args.id}". Find the board with list_library or search.` };
      rememberTitle(session, current.id, current.title, current.type);
      if (current.type !== "whiteboard") return { ok: false, content: `*${current.title}* is a ${current.type}, not a board; read it with read_artifact.` };
      ctx.relabel?.(`Looking at *${current.title}*${args.region || args.node ? " up close" : ""}`);
      const board = normalizeWhiteboardContent(current.content);
      let region = args.region;
      let pageRef = args.page;
      if (args.node) {
        const node = board.nodes.find((item) => item.id === args.node);
        if (!node) return { ok: false, content: `view_board: no object ${args.node} on *${current.title}*; read_artifact lists the ids.` };
        const pad = Math.max(40, Math.max(node.width, node.height) * 0.15);
        region = { x: node.x - pad, y: node.y - pad, width: node.width + pad * 2, height: node.height + pad * 2 };
        const at = board.pages.findIndex((page) => page.id === node.pageId);
        pageRef = at >= 0 ? String(at + 1) : pageRef;
      }
      let where: ReturnType<typeof pageOf>;
      try {
        where = pageOf(board, pageRef);
      } catch (error) {
        return { ok: false, content: `view_board: ${error instanceof Error ? error.message : String(error)}` };
      }
      const picture = await session.backend.viewBoard({ artifactId: current.id, content: current.content, pageId: where.page.id, region }, ctx.signal);
      const seen = `data:${picture.mime};base64,${picture.base64}`;
      const pageWords = where.count > 1 ? `page ${where.index + 1} of ${where.count}, "${where.page.name}"` : "its page";
      const notes = [
        `*${current.title}* (id ${current.id}), ${pageWords}, drawn ${picture.width}×${picture.height} px: ${region ? `the part at ${round(picture.frame)}` : "the whole page"}, 1 board unit = ${picture.scale.toFixed(2)} px.`,
        picture.whole ? `The page's objects span ${round(picture.whole)}.` : "The page is empty.",
        `${picture.shown} object${picture.shown === 1 ? "" : "s"} in view${picture.ink ? `, ${picture.ink} of them ink` : ""}. The top and left edges mark board coordinates.`,
        picture.scale < LEGIBLE_SCALE
          ? "At this size small writing and handwriting are hard to read: look again with region (read its numbers off the rulers) or node to see a part up close."
          : "Look again with region or node to see any part closer.",
      ];
      return {
        ok: true,
        content: notes.join(" "),
        parts: [{ type: "image_url", image_url: { url: seen } }],
        ...(await lookedAt(session.backend, `Looked at ${current.title}`, [{ title: `${current.title}${region ? ", up close" : ""}`, url: seen }])),
        doneLabel: `Looked at *${current.title}*${region ? " up close" : ""}`,
        sources: [{ id: current.id, title: current.title, workId: current.id }],
      };
    },
  };
}
