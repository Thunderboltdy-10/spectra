/*
 * The gateway's usage, per person and minute (docs/workspace/06-data.md,
 * "What it costs, measured"): edit bytes passed through a room and the time
 * each person had a room open. Sums go to the telemetry Worker's /gateway
 * once a minute; nothing is sent where no Worker is set, and a failed send
 * is dropped rather than retried, so the gateway never queues usage.
 */

const MINUTE_MS = 60_000;
/** The Worker takes at most 500 rows a request. */
const MAX_ROWS = 500;

/**
 * @param {{ url?: string; secret?: string; fetch?: typeof fetch; now?: () => number; log?: (line: string) => void }} options
 */
export function createCollaborationMeter(options = {}) {
  const url = options.url?.trim().replace(/\/$/, "");
  const secret = options.secret ?? "";
  const enabled = Boolean(url) && secret.length >= 32;
  const send = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line) => process.stderr.write(`${line}\n`));
  /** `${person}|${school}|${minute}` → sums */
  const sums = new Map();
  /** An open room per connection: who, and since when its time was last counted. */
  const open = new Map();

  function add(person, school, at, bytes, roomMs) {
    if (!person) return;
    const minute = Math.floor(at / MINUTE_MS) * MINUTE_MS;
    const key = `${person}|${school ?? ""}|${minute}`;
    const row = sums.get(key) ?? { person, school: school || undefined, minute, bytes: 0, roomMs: 0 };
    row.bytes += bytes;
    row.roomMs += roomMs;
    sums.set(key, row);
  }

  /** Room time runs to `at`, split at minute boundaries so each minute holds its own. */
  function accrue(entry, at) {
    let from = entry.since;
    while (from < at) {
      const end = Math.min(at, Math.floor(from / MINUTE_MS) * MINUTE_MS + MINUTE_MS);
      add(entry.person, entry.school, from, 0, end - from);
      from = end;
    }
    entry.since = at;
  }

  return {
    enabled,
    /** An update one person sent into a room. */
    bytes(context, byteLength) {
      if (!enabled || !(byteLength > 0)) return;
      add(context?.accountId, context?.schoolId, now(), byteLength, 0);
    },
    opened(connection) {
      const context = connection?.context;
      if (!enabled || !context?.accountId || open.has(connection)) return;
      open.set(connection, { person: String(context.accountId), school: context.schoolId ? String(context.schoolId) : "", since: now() });
    },
    closed(connection) {
      const entry = open.get(connection);
      if (!entry) return;
      accrue(entry, now());
      open.delete(connection);
    },
    /** Sends every finished minute (and, with `all`, the current one too). */
    async flush(all = false) {
      if (!enabled) return 0;
      const at = now();
      for (const entry of open.values()) accrue(entry, at);
      const current = Math.floor(at / MINUTE_MS) * MINUTE_MS;
      const rows = [];
      for (const [key, row] of sums) {
        if (!all && row.minute >= current) continue;
        sums.delete(key);
        if (row.bytes > 0 || row.roomMs > 0) rows.push(row);
      }
      for (let start = 0; start < rows.length; start += MAX_ROWS) {
        try {
          const response = await send(`${url}/gateway`, {
            method: "POST",
            headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
            body: JSON.stringify(rows.slice(start, start + MAX_ROWS)),
          });
          if (!response.ok) log(`[meter] the telemetry service answered ${response.status}`);
        } catch (error) {
          log(`[meter] usage not sent: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return rows.length;
    },
    /** Rooms still open (for tests). */
    get openRooms() {
      return open.size;
    },
  };
}
