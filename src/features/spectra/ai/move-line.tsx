"use client";

import type { ReactNode } from "react";
import type { Maker } from "../../../../shared/models";
import { moveReason, moveTitle, type Move } from "../../../../shared/model-switch";
import { RuntimeLogo } from "./runtime-logo";
import { thinkingLabel } from "./thinking-levels";

/** "18:00", "Thu 18:00", "4 Jan": when a limit is over, as short as it can be said. */
export function untilWords(at: number, now = Date.now()) {
  const day = (time: number) => new Date(time).toDateString();
  if (at - now > 6 * 86_400_000) return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return new Date(at).toLocaleString(undefined, { ...(day(at) === day(now) ? {} : { weekday: "short" }), hour: "numeric", minute: "2-digit" });
}

/** A line across the chat about who answers, with what can be done about it beneath. */
export function QuietLine({ maker, title, reason, about, children }: { maker: Maker; title: string; reason?: string; about: string; children?: ReactNode }) {
  return (
    <div className="move-line" role="note" aria-label={reason ? `${title.replace(/\.$/, "")}. ${reason}` : title} data-move={about}>
      <span className="move-line-rule" aria-hidden />
      <span className="move-line-words">
        <span className="move-line-title">
          <RuntimeLogo provider={maker} size={13} className="shrink-0" />
          {title}
        </span>
        {reason ? <span>{reason}</span> : null}
        {children ? <span className="move-line-actions">{children}</span> : null}
      </span>
      <span className="move-line-rule" aria-hidden />
    </div>
  );
}

/** Where the one who answers changed: a quiet line in a chat that goes on. */
export function MoveLine({ move }: { move: Move }) {
  return <QuietLine about={move.why} maker={move.to.maker} title={moveTitle(move, thinkingLabel)} reason={moveReason(move, untilWords) ?? undefined} />;
}

export function MoveLines({ moves }: { moves: readonly Move[] | undefined }) {
  return moves?.map((move, at) => <MoveLine key={`${move.why}:${at}`} move={move} />) ?? null;
}
