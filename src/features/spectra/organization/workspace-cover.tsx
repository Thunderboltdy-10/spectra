import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import { presentNode } from "../artifacts/presentation";

/*
 * What is on a workspace's cover: its name, and in numbers how much of each
 * kind of artifact it holds. Never the artifacts themselves.
 */

export type WorkspaceTally = { artifacts: number; tasks: number; threads: number; kinds: Record<string, number> };

/** How many kinds are counted out before the rest are added up. */
const KINDS_SHOWN = 3;

function kindsOf(kinds: Record<string, number> | undefined) {
  // Kinds that look alike (a type this build doesn't know draws as a document) are one.
  const looks = new Map<string, { look: ReturnType<typeof presentNode>; count: number }>();
  for (const [key, count] of Object.entries(kinds ?? {})) {
    const look = presentNode(key);
    const at = looks.get(look.label);
    looks.set(look.label, { look, count: (at?.count ?? 0) + count });
  }
  return [...looks.values()].sort((a, b) => b.count - a.count);
}

export function CoverCounts({ kinds, threads = 0, children }: { kinds: Record<string, number> | undefined; threads?: number; /** What to say when there is nothing to count. */ children?: ReactNode }) {
  const all = kindsOf(kinds);
  const rest = all.slice(KINDS_SHOWN).reduce((sum, { count }) => sum + count, 0);
  if (!all.length && !threads) return <span>{children}</span>;
  return (
    <span className="workspace-cover-counts">
      {all.slice(0, KINDS_SHOWN).map(({ look, count }) => (
        <span key={look.label} title={`${look.label}: ${count}`}>
          <Icon name={look.glyph} size={14} />
          <span className="sr-only">{look.label} </span>
          {count}
        </span>
      ))}
      {rest ? <span title={`${rest} of other kinds`}>+{rest}</span> : null}
      {threads && all.length < KINDS_SHOWN ? (
        <span title={`Threads: ${threads}`}>
          <Icon name="conversations" size={14} />
          <span className="sr-only">Threads </span>
          {threads}
        </span>
      ) : null}
    </span>
  );
}
