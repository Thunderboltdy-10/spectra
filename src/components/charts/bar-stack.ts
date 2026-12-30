/* How one bar of touching-bars.tsx is built up, as shares of the whole height. */

/** What is there at all can be seen, however small it is beside the rest. */
const LEAST = 0.035;
/** How far one colour runs into the next. */
const BLEND = 0.045;

export type Stack = { height: number; parts: ReadonlyArray<{ part: number; from: number; to: number }> };

export const mostOf = (bars: ReadonlyArray<{ values: readonly number[] }>) => Math.max(0, ...bars.map((bar) => bar.values.reduce((sum, value) => sum + value, 0)));

/** The parts of a bar one above another, from 0 to 1 of the bar itself, and how tall it is beside the tallest. */
export function stackOf(values: readonly number[], most: number): Stack {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (!(total > 0) || !(most > 0)) return { height: 0, parts: [] };
  const there = values.map((value, part) => ({ part, value })).filter(({ value }) => value > 0);
  const height = Math.min(1, Math.max(total / most, LEAST * there.length));
  const least = Math.min(1 / there.length, LEAST / height);
  // The small ones are raised to where they can be seen; the large ones give what that takes.
  const small = there.filter(({ value }) => value / total < least);
  const room = 1 - small.length * least;
  const large = total - small.reduce((sum, { value }) => sum + value, 0);
  let from = 0;
  const parts = there.map(({ part, value }) => {
    const share = value / total < least ? least : (value / large) * room;
    const placed = { part, from, to: from + share };
    from = placed.to;
    return placed;
  });
  return { height, parts };
}

/** The colours up a bar: each its own over most of its part, and close to the next one they run together. */
export function stopsOf({ height, parts }: Stack): Array<{ part: number; at: number }> {
  return parts.flatMap(({ part, from, to }, index) => {
    const soft = (other: { from: number; to: number } | undefined) => (other ? Math.min(BLEND / height, (to - from) * 0.4, (other.to - other.from) * 0.4) : 0);
    return [
      { part, at: from + soft(parts[index - 1]) },
      { part, at: to - soft(parts[index + 1]) },
    ];
  });
}
