/*
 * Sampled page timings (06, "Everything else"): one in ten page views sends its
 * load time, worst interaction delay and slow renders. Pages are named by their
 * route with ids taken out, so nothing here says what a person opened.
 */

export type PageSample = {
  page: string;
  device: "low" | "mid" | "high";
  release: string;
  loadMs: number;
  inpMs: number;
  slowRenders: number;
  longTaskMs: number;
};

const clamp = (value: unknown, max: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(0, Math.round(value))) : 0;

export function pageSampleOf(body: unknown): PageSample | null {
  if (!body || typeof body !== "object") return null;
  const raw = body as Record<string, unknown>;
  const page = typeof raw.page === "string" && /^\/[a-z0-9/:_-]{0,80}$/.test(raw.page) ? raw.page : null;
  const device = raw.device === "low" || raw.device === "mid" || raw.device === "high" ? raw.device : null;
  if (!page || !device) return null;
  const release = typeof raw.release === "string" && /^[\w.-]{1,40}$/.test(raw.release) ? raw.release : "unknown";
  return {
    page,
    device,
    release,
    loadMs: clamp(raw.loadMs, 120_000),
    inpMs: clamp(raw.inpMs, 60_000),
    slowRenders: clamp(raw.slowRenders, 10_000),
    longTaskMs: clamp(raw.longTaskMs, 600_000),
  };
}

export function pagePoint(sample: PageSample) {
  return {
    indexes: [sample.page],
    blobs: [sample.page, sample.device, sample.release],
    doubles: [sample.loadMs, sample.inpMs, sample.slowRenders, sample.longTaskMs],
  };
}

/** The value at a share of a sorted list: what the Speed tab calls the 95th percentile. */
export function quantile(sorted: number[], share: number) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]!;
}
