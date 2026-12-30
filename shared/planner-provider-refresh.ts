import { replaceElements, withoutLineEnds, withoutTags } from "./markup";
import { refreshPlannerSourceProjection } from "./planner-source.mjs";

/** Provider-owned facts applied to one personal planner. Shared by the direct
 * no-room effect, the canonical room action and its admitting mutation. */
export type PlannerProviderMode = "refresh" | "removed" | "rebase" | "keep_overlay";
export type PlannerProviderValue = { title: string; summary?: string; tags: string[]; content: unknown };
export type PlannerProviderText = { title?: string; description?: string; summary?: string };
export type PlannerProviderSource = {
  normalized: unknown; providerRecordId: string; payloadVersion: string; sourceHash: string;
};
export type PlannerProviderIntent = {
  mode: PlannerProviderMode;
  previousSourceHash: string;
  /** Normalized previous provider text. Absent means unknown, never empty. */
  previousText?: PlannerProviderText;
};

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function managebacText(value: unknown, maximum: number, fallback = "") {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, maximum) : fallback;
}

/** Strip ManageBac HTML so planner summaries/descriptions never show raw tags. */
export function managebacPlainText(value: unknown, maximum: number, fallback = "") {
  if (typeof value !== "string") return fallback;
  const stripped = withoutLineEnds(withoutTags(value
    .replace(/<br\s{0,9}\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, "\n"))
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'"))
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return (stripped || fallback).slice(0, maximum);
}

/** The school's ManageBac site, where a link in a task's words points into it. */
export function managebacPortalOrigin(html: unknown) {
  const found = typeof html === "string"
    ? /https:\/\/([a-z0-9-]+\.managebac\.(?:com|us|cn))\/(?:attachments|privacy_attachments|student|teacher|parent)\//i.exec(html)
    : null;
  return found ? `https://${found[1]!.toLowerCase()}` : undefined;
}

/** Where a link in ManageBac's words leads: web and mail links, and its own relative ones once its site is known. */
export function managebacHref(value: string, portalOrigin?: string | null) {
  const href = value.trim().replace(/&amp;/gi, "&");
  if (/^(https?:\/\/|mailto:)/i.test(href)) return href;
  if (href.startsWith("//")) return `https:${href}`;
  return href.startsWith("/") && portalOrigin ? `${portalOrigin}${href}` : null;
}

/** ManageBac HTML as words with its links kept, for reading rather than storing. */
export function managebacLinkedText(value: unknown, maximum: number, portalOrigin?: string | null) {
  if (typeof value !== "string") return "";
  const attribute = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1] ?? "";
  const pictured = value
    .replace(/<(?:img|iframe|video|source)\b([^<>]*)>/gi, (_, tag: string) => {
      const href = managebacHref(attribute(tag, "src"), portalOrigin);
      return href ? ` <a href="${href}">${attribute(tag, "alt") || "picture or video"}</a> ` : "";
    });
  const linked = replaceElements(pictured, ["a"], (tag, inner) => {
    const href = managebacHref(attribute(tag, "href"), portalOrigin);
    const words = withoutTags(inner, " ").replace(/\s+/g, " ").trim();
    return href ? (words && words !== href ? `[${words}](${href})` : href) : words;
  }).replace(/<li\b[^<>]*>/gi, "- ");
  return managebacPlainText(linked, maximum);
}

/** The copied text a planner received from one provider generation. */
export function plannerProviderText(normalized: unknown): PlannerProviderText {
  const value = object(normalized);
  const title = value.title ?? value.name;
  return {
    ...(typeof title === "string" ? { title: managebacText(title, 240) } : {}),
    ...(typeof value.description === "string" ? {
      description: managebacPlainText(value.description, 20_000),
      summary: managebacPlainText(value.description, 600),
    } : {}),
  };
}

/** Order-independent digest binding a prepared room update to the exact
 * artifact head it was computed from. */
export async function plannerProviderDigest(value: unknown): Promise<string> {
  const ordered = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(ordered);
    if (!item || typeof item !== "object") return item;
    return Object.fromEntries(Object.entries(item).filter(([, child]) => child !== undefined)
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, child]) => [key, ordered(child)]));
  };
  const bytes = new TextEncoder().encode(JSON.stringify(ordered(value)));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    byte => byte.toString(16).padStart(2, "0")).join("");
}

export function plannerProviderArtifactIdentity(artifact: {
  title: string; summary?: string; content: unknown; tags: string[]; updatedAt: number;
  currentVersionId?: string; contentHash?: string; liveStateVectorHash?: string;
}) {
  const { title, summary, content, tags, updatedAt, currentVersionId, contentHash, liveStateVectorHash } = artifact;
  return { title, summary, content, tags, updatedAt, currentVersionId, contentHash, liveStateVectorHash };
}

function timestamp(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && Number.isFinite(Date.parse(value))) return Date.parse(value);
  return undefined;
}

/** Apply only provider-owned facts to the actual current planner. They always
 * advance; text the student rewrote stays theirs, and advances only while it
 * still equals the previous provider text.
 * Throws MANAGEBAC_PROJECTION_RELINKED for another source. */
/** What a plan made for a school task is called. */
export function taskPlanName(taskTitle: string) {
  return `Your plan for ${taskTitle}`.slice(0, 240);
}

export function preparePlannerProviderValue(
  current: PlannerProviderValue, source: PlannerProviderSource, intent: PlannerProviderIntent,
): PlannerProviderValue {
  const content = object(current.content);
  const oldSource = object(content.source);
  if ((oldSource.provider !== undefined && oldSource.provider !== "managebac") ||
      oldSource.externalId !== source.providerRecordId)
    throw new Error("MANAGEBAC_PROJECTION_RELINKED");
  if (intent.mode === "removed")
    return { ...current, content: { ...content, source: { ...oldSource, status: "removed" } } };
  const normalized = object(source.normalized);
  const next = refreshPlannerSourceProjection({ ...current, summary: current.summary }, {
    previousSourceHash: intent.previousSourceHash,
    // Keeping an overlay advances official facts but never copied text.
    previous: intent.mode === "keep_overlay" ? undefined : intent.previousText,
    force: true,
    next: {
      title: managebacText(normalized.title ?? normalized.name, 240, current.title),
      description: managebacPlainText(normalized.description, 20_000),
      summary: managebacPlainText(normalized.description, 600),
      dueAt: timestamp(normalized.dueAt),
      source: {
        ...oldSource, provider: "managebac", externalId: source.providerRecordId,
        version: source.payloadVersion, hash: source.sourceHash, status: "active",
        lockedFields: ["taskTitle", "description", "dueAt", "source"],
      },
    },
  });
  if (!next) throw new Error("MANAGEBAC_PROJECTION_BASE_CONFLICT");
  // A plan still called after its task follows the task's new name.
  const previousTitle = intent.mode === "keep_overlay" ? undefined : intent.previousText?.title;
  const title = previousTitle !== undefined && current.title === taskPlanName(previousTitle)
    ? taskPlanName(managebacText(normalized.title ?? normalized.name, 240, previousTitle))
    : next.title;
  return { title, summary: next.summary, tags: next.tags, content: next.content };
}
