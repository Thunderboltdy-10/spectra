/*
 * What Spectra still has to show, one list per task. Everything it does on
 * screen for someone watching goes through here (the pages it goes to, the
 * controls it presses, the artifacts it writes in), so each thing is shown
 * once, whole, and in the order it was done. Beside someone, only what is
 * already in front of them is shown, and what waits too long is left out.
 */

export type TurnContext = { /** The list went on without it: whatever it still wanted to do is not done. */ over: () => boolean };
export type Turn = {
  /** Where it happens: a page, or `artifact:<id>`. */
  page: string;
  /** What it shows. The same thing is not shown twice. */
  key?: string;
  /** The tool call behind it: one that fails before its turn is not shown. */
  call?: string;
  /** The longest it may take. */
  limitMs?: number;
  run: (turn: TurnContext) => Promise<void> | void;
  /** Its turn never came: what it would have left behind. */
  dropped?: () => void;
};

const TURN_MS = 12_000;
/** This many of the last things shown are remembered: a second try at one of them shows nothing new. */
const REMEMBERED = 6;

type Line = { turns: Turn[]; running: boolean; end: () => void };
const lines = new Map<string, Line>();
const shown = new Map<string, string[]>();

/**
 * Where a turn goes: in the order it was done, but together with what is still
 * to be shown on the same page. Several changes are often made at once, and
 * going back and forth between their pages would show none of them.
 */
export function turnIn(line: readonly { page: string }[], page: string): number {
  const last = line.findLastIndex((turn) => turn.page === page);
  return last < 0 ? line.length : last + 1;
}

export function takeTurn(actorId: string, turn: Turn): void {
  const line = lines.get(actorId);
  if (turn.key && (line?.turns.some((entry) => entry.key === turn.key) || shown.get(actorId)?.includes(turn.key))) {
    turn.dropped?.();
    return;
  }
  if (line) {
    line.turns.splice(turnIn(line.turns, turn.page), 0, turn);
    return;
  }
  const fresh: Line = { turns: [turn], running: true, end: () => undefined };
  lines.set(actorId, fresh);
  void play(actorId, fresh);
}

async function play(actorId: string, line: Line) {
  while (line.running && line.turns[0]) {
    const turn = line.turns[0];
    if (turn.key) shown.set(actorId, [...(shown.get(actorId) ?? []), turn.key].slice(-REMEMBERED));
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cut = new Promise<void>((resolve) => {
      line.end = resolve;
      timer = setTimeout(resolve, turn.limitMs ?? TURN_MS);
    });
    // Started here and now, so the first of a task answers at once.
    const done = (async () => turn.run({ over: () => over }))().catch(() => undefined);
    await Promise.race([done, cut]);
    clearTimeout(timer);
    over = true;
    if (line.turns[0] === turn) line.turns.shift();
  }
  if (lines.get(actorId) === line) lines.delete(actorId);
}

/** Whether there is still something of it to show. */
export const isShowing = (actorId: string) => lines.has(actorId);
export const waitingTurns = (actorId: string) => Math.max(0, (lines.get(actorId)?.turns.length ?? 0) - 1);
/** Where it shows something now. */
export const pageNow = (actorId: string): string | undefined => lines.get(actorId)?.turns[0]?.page;
/** Whether a page is in its list, now or later. */
export const isInLine = (actorId: string, page: string) => Boolean(lines.get(actorId)?.turns.some((turn) => turn.page === page));

/** A call that did not work: what it would have shown never happened. */
export function forgetCall(actorId: string, call: string): void {
  const line = lines.get(actorId);
  if (!line) return;
  const left = line.turns.filter((turn, index) => index > 0 && turn.call === call);
  line.turns = line.turns.filter((turn) => !left.includes(turn));
  for (const turn of left) turn.dropped?.();
}

/** The person has the page again: nothing more is shown there. */
export function clearLine(actorId: string): void {
  const line = lines.get(actorId);
  if (!line) return;
  const left = line.turns.splice(1);
  line.running = false;
  lines.delete(actorId);
  line.end();
  for (const turn of left) turn.dropped?.();
}

/** The task is over. */
export function forgetLine(actorId: string): void {
  shown.delete(actorId);
}

/** Tests only. */
export function __resetLines(): void {
  for (const actorId of [...lines.keys()]) clearLine(actorId);
  shown.clear();
}
