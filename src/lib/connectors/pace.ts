/*
 * How fast Spectra asks a provider, for each connection. It starts at the
 * provider's usual pace, slows down when the provider says "too many
 * requests", and speeds up again as answers come back, so a big import runs as
 * fast as the account allows and never faster.
 */

/** The longest a call waits out here; longer, and the job rests instead (RATE_LIMITED). */
export const WAIT_HERE_MS = 15_000;
const SLOWEST_MS = 3_000;

export function pacer(usualMs: number) {
  const lines = new Map<string, { next: number; gap: number }>();
  const line = (key: string) => {
    let row = lines.get(key);
    if (!row) {
      row = { next: 0, gap: usualMs };
      lines.set(key, row);
      if (lines.size > 2_000) lines.delete(lines.keys().next().value!);
    }
    return row;
  };
  return {
    /** Waits for this call's turn. */
    async turn(key: string) {
      const row = line(key);
      const now = Date.now();
      const at = Math.max(now, row.next);
      row.next = at + row.gap;
      if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
    },
    /** An answer came back: a little faster, down to the usual pace. */
    eased(key: string) {
      const row = line(key);
      if (row.gap > usualMs) row.gap = Math.max(usualMs, row.gap * 0.9);
    },
    /** Too many requests: the calls of this connection come further apart from then on, after a short wait if one was asked for. */
    slowed(key: string, waitMs: number) {
      const row = line(key);
      row.gap = Math.min(SLOWEST_MS, Math.max(row.gap, 50) * 2);
      row.next = Math.max(row.next, Date.now() + waitMs);
    },
    gap: (key: string) => line(key).gap,
  };
}
