/** An authoring problem the model can fix. The message names the op and field. */
export class AuthoringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthoringError";
  }
}

export type IdFactory = (prefix: string) => string;

/** Short unique ids for new nodes, slides, cells and items. */
export function defaultIdFactory(): IdFactory {
  return (prefix) => `${prefix}-${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
}

/**
 * The same ids for the same call, wherever it is read: the page draws an
 * artifact from the words still arriving, and the saved one takes its place
 * item by item.
 */
export function idsOfCall(callId: string): IdFactory {
  let hash = 2166136261;
  for (let index = 0; index < callId.length; index += 1) hash = Math.imul(hash ^ callId.charCodeAt(index), 16777619) >>> 0;
  const own = hash.toString(36).padStart(7, "0");
  const next = sequentialIdFactory();
  return (prefix) => next(`${prefix}-${own}`);
}

/** Deterministic ids for tests. */
export function sequentialIdFactory(): IdFactory {
  const counts = new Map<string, number>();
  return (prefix) => {
    const next = (counts.get(prefix) ?? 0) + 1;
    counts.set(prefix, next);
    return `${prefix}-${next}`;
  };
}

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function text(value: unknown): string {
  return typeof value === "string" ? value : value === undefined || value === null ? "" : String(value);
}

export function truncate(value: string, max: number) {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

/** Placeholder copy that editors insert into new nodes; it counts as empty. */
export const PLACEHOLDER_TEXT = new Set(
  [
    "",
    "add a clear idea",
    "add the supporting idea",
    "add a visual",
    "add a thought",
    "add text",
    "concept",
    "click to add text",
    "title",
    "new slide",
  ].map((entry) => entry.toLowerCase()),
);

const NUMBERED_PLACEHOLDER = /^(?:key idea|idea|slide|item|card|node|question) \d+$/i;

export function isPlaceholder(value: unknown) {
  const trimmed = text(value).trim();
  return PLACEHOLDER_TEXT.has(trimmed.toLowerCase()) || NUMBERED_PLACEHOLDER.test(trimmed);
}
