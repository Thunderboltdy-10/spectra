import { MAKER_NAME, isMaker } from "../../../../shared/models";
import { moveBetween, openingMove, readAnswerer, readInsteadOf, readMoves, type Answerer, type Move } from "../../../../shared/model-switch";

/*
 * Where a chat's quiet lines stand (docs/workspace/07-ai.md, "Changing who
 * answers"). The person picks another AI and then writes, so that line is above
 * their message; when it changed for another reason (a limit, a computer that
 * is away) it is above the reply it changed for, or inside it.
 */

type Said = { _id: string; role: string; runId?: string; metadata?: unknown };

/** Who wrote a reply. One from before models were kept only says whose it was. */
export function replyBy(metadata: unknown): Answerer | null {
  const row = (metadata ?? {}) as { answeredBy?: unknown; answeredWith?: unknown };
  return readAnswerer(row.answeredBy) ?? (isMaker(row.answeredWith) ? { maker: row.answeredWith, name: MAKER_NAME[row.answeredWith] } : null);
}

const hasModel = (metadata: unknown) => readAnswerer((metadata as { answeredBy?: unknown } | undefined)?.answeredBy) !== null;

/** The changes a reply began with, from what is kept with it; for one from before they were, from the reply before it. */
function movesOf(reply: Said, before: Said | undefined): Move[] {
  const kept = readMoves((reply.metadata as { moves?: unknown } | undefined)?.moves);
  if (kept.length || !before || (hasModel(reply.metadata) && hasModel(before.metadata))) return kept;
  const [then, now] = [replyBy(before.metadata), replyBy(reply.metadata)];
  const move = then && now && then.maker !== now.maker ? moveBetween(then, now) : null;
  return move ? [move] : [];
}

/** Changes inside a reply, where they came. */
export const movesWithin = (moves: readonly Move[] | undefined) => (moves ?? []).filter((move) => move.at > 0);

export type MoveLines = {
  /** Above these messages. */
  above: ReadonlyMap<string, Move[]>;
  /** Above a message still on its way, or at the foot: chosen, and nothing said with it yet. */
  coming: Move[];
  /** Under the reply being written: chosen meanwhile, and from the next message on. */
  after?: Move;
};

/**
 * @param next who answers the next message, when that is known and can.
 * @param live what the reply being written has said of itself.
 */
export function moveLines(messages: readonly Said[], next: Answerer | null, live?: { runId?: string; answeredBy?: Answerer; moves?: readonly Move[] } | null): MoveLines {
  const above = new Map<string, Move[]>();
  const put = (id: string, moves: Move[]) => void (moves.length && above.set(id, [...(above.get(id) ?? []), ...moves]));
  let before: Said | undefined;
  /** The first message since the last reply. */
  let asked: Said | undefined;
  for (const message of messages) {
    if (message.role === "user") asked ??= message;
    if (message.role !== "assistant") continue;
    const start = movesOf(message, before).filter((move) => move.at === 0);
    put((asked ?? message)._id, start.filter((move) => move.why === "chosen"));
    put(message._id, start.filter((move) => move.why !== "chosen"));
    before = message;
    asked = undefined;
  }
  // While a reply is being written it says itself who writes it; what is chosen meanwhile counts from the next message.
  const last = before && hasModel(before.metadata) ? replyBy(before.metadata) : null;
  // One that only stood in gives its place back by itself: that is no choice, and the next reply says it.
  const instead = readInsteadOf((before?.metadata as { insteadOf?: unknown } | undefined)?.insteadOf);
  const opening = next && openingMove({ before: last, instead, chosen: next, who: next });
  const chosen = opening?.why === "chosen" ? opening : null;
  const coming = live?.answeredBy ? (live.moves ?? []).filter((move) => move.at === 0 && move.why === "chosen") : chosen ? [chosen] : [];
  const after = (next && live?.answeredBy && moveBetween(live.answeredBy, next)) || undefined;
  if (!asked || !coming.length) return { above, coming, after };
  put(asked._id, coming);
  return { above, coming: [], after };
}
