/** One line of a change: where it was, where it is, and whether it came or went. */
export type DiffLine = { kind: "same" | "added" | "removed" | "gap"; before?: number; after?: number; text: string };

/** Reads a unified diff. One without headers (a change that is only proposed) has no line numbers. */
export function readDiff(diff: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let before: number | undefined;
  let after: number | undefined;
  const source = diff.split("\n");
  if (source.at(-1) === "") source.pop();
  for (const line of source) {
    if (line.startsWith("@@")) {
      const [, from, to, where] = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(line) ?? [];
      before = from === undefined ? undefined : Number(from);
      after = to === undefined ? undefined : Number(to);
      if (lines.length || where) lines.push({ kind: "gap", text: where ?? "" });
    } else if (line.startsWith("+")) {
      lines.push({ kind: "added", after, text: line.slice(1) });
      if (after !== undefined) after += 1;
    } else if (line.startsWith("-")) {
      lines.push({ kind: "removed", before, text: line.slice(1) });
      if (before !== undefined) before += 1;
    } else if (!line.startsWith("\\")) {
      lines.push({ kind: "same", before, after, text: line.slice(1) });
      if (before !== undefined) before += 1;
      if (after !== undefined) after += 1;
    }
  }
  return lines;
}

export function countDiff(diff: string) {
  let added = 0;
  let removed = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+")) added += 1;
    else if (line.startsWith("-")) removed += 1;
  }
  return { added, removed };
}
