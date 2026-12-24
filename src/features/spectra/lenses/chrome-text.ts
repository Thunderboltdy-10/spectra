/** The one stretch of `before` that changed, and what it became. */
export function changedStretch(before: string, after: string) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  return { from: start, to: before.length - end, inserted: after.slice(start, after.length - end) };
}

/**
 * Spectra's header box was one line until December 2026: it ran the lines of a
 * Word header together, and nothing could write that back. Each line again,
 * when what changed since falls inside one of them.
 */
export function withItsLines(before: string, after: string) {
  const lines = before.split("\n");
  if (lines.length < 2 || !after || after.includes("\n")) return after;
  const { from, to, inserted } = changedStretch(lines.join(""), after);
  let offset = 0;
  for (const [index, line] of lines.entries()) {
    if (offset <= from && to <= offset + line.length)
      return lines.with(index, line.slice(0, from - offset) + inserted + line.slice(to - offset)).join("\n");
    offset += line.length;
  }
  return after;
}
