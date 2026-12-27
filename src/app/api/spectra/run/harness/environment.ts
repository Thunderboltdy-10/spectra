import type { ProposalRead } from "../../../../../../convex/proposals";
import type { MemoryHead } from "../../../../../../shared/memory-files";
import { proposedRef } from "../../../../../../shared/proposals";
import type { RunSource } from "@/features/spectra/ai/harness/sources";
import { DEFAULT_PERMISSION_PREFS, readPermissionPrefs, type PermissionPrefs } from "@/features/spectra/ai/harness/permissions";
import type { EnvironmentInput, EnvironmentPlace, EnvironmentPointer, EnvironmentRecentWork } from "@/features/spectra/ai/harness/prompt";
import { attachedFileNote, notesMessage } from "@/features/spectra/ai/harness/compaction";
import type { CarriedRead, HarnessContentPart, HarnessMessage } from "@/features/spectra/ai/harness/types";
import type { PreparedAttachment, RunPointers } from "./contract";
import { rows } from "./effects";
import { query } from "./io";

/*
 * What Spectra knows at the start of a run: who the user is, where they are,
 * what is open and what they pointed at (titles, summaries and what each is
 * about, never content), their Bridge and permission choices, a short index
 * of what they asked Spectra to remember, and this thread's past: its running
 * notes and recent turns. Nothing about the content on screen is injected:
 * the model searches and reads. Every read is best effort and they all run
 * in parallel: missing context never fails a run.
 */

const HISTORY_MESSAGES = 80;
const HISTORY_MESSAGE_CHARS = 8_000;
const ATTACHMENT_TEXT_CHARS = 60_000;
const POINTERS = 12;
const SELECTION_CHARS = 1_000;
/** A Bridge seen this recently is treated as online. */
const BRIDGE_ONLINE_MS = 5 * 60_000;
/** The most recently active workspaces named to the model as places to file work. */
const PLACES = 24;

const text = (value: unknown) => (typeof value === "string" ? value : "");

export function validTimeZone(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value.trim() });
    return value.trim();
  } catch {
    return undefined;
  }
}

function pointer(value: unknown): EnvironmentPointer | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = text(row.id).trim().slice(0, 160);
  const type = text(row.type).trim().slice(0, 40);
  if (!id || !type) return null;
  return { id, type, title: text(row.title).replace(/\s+/g, " ").trim().slice(0, 160) || "Untitled" };
}

function pointers(value: unknown) {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: EnvironmentPointer[] = [];
  for (const entry of value) {
    const item = pointer(entry);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
    if (result.length >= POINTERS) break;
  }
  return result;
}

/**
 * The client's pointers, bounded and normalised. They are labels, never
 * permissions: every read and write still checks access on the server.
 */
export function normalizePointers(value: unknown): RunPointers {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const open = pointers(source.open);
  const references = pointers(source.references);
  const tray = pointers(source.tray);
  const work = pointer(source.work);
  const selectionRow = source.selection && typeof source.selection === "object" ? (source.selection as Record<string, unknown>) : null;
  const selectionText = text(selectionRow?.text).trim();
  const selectionIn = pointer(selectionRow?.in);
  const currentView = text(source.currentView).trim().slice(0, 200);
  return {
    ...(currentView ? { currentView } : {}),
    ...(open.length ? { open } : {}),
    ...(references.length ? { references } : {}),
    ...(tray.length ? { tray } : {}),
    ...(work ? { work } : {}),
    ...(selectionText
      ? {
          selection: {
            text: selectionText.length > SELECTION_CHARS ? `${selectionText.slice(0, SELECTION_CHARS)}…` : selectionText,
            ...(selectionIn ? { in: selectionIn } : {}),
          },
        }
      : {}),
  };
}

export type RunPreferences = {
  permissions: PermissionPrefs;
  /** Whether Spectra may work ahead on a work by itself. */
  prepareWork: boolean;
  runtime: {
    provider: unknown;
    model?: string;
    reasoning?: "low" | "medium" | "high";
    /** What to try, in order, when the chosen runtime can't answer. */
    then: Array<"codex" | "claude" | "spectra">;
    /** Each subscription's chosen model, for when the run moves to it. */
    models: { codex?: string; claude?: string };
  };
};

const RUNTIMES = new Set(["codex", "claude", "spectra"]);

const UNREACHABLE_STATES = new Set(["signed-out", "not-installed", "no-bridge", "error"]);

/** What the client said it can't reach. A hint only: it can reorder the person's own runtimes, nothing more. */
export function normalizeUnreachable(value: unknown): Array<{ runtime: "codex" | "claude"; state: "signed-out" | "not-installed" | "no-bridge" | "error" }> {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 2).flatMap((entry) => {
    const row = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
    return (row.runtime === "codex" || row.runtime === "claude") && typeof row.state === "string" && UNREACHABLE_STATES.has(row.state)
      ? [{ runtime: row.runtime, state: row.state as "signed-out" | "not-installed" | "no-bridge" | "error" }]
      : [];
  });
}

/** The stored order, or Spectra's model when there is none. */
export function runtimeOrder(value: unknown): RunPreferences["runtime"]["then"] {
  if (!Array.isArray(value)) return ["spectra"];
  return [...new Set(value.filter((item): item is "codex" | "claude" | "spectra" => typeof item === "string" && RUNTIMES.has(item)))];
}

/** The account's settings a run obeys: one read for all of them. */
export async function readRunPreferences(actorClerkId: string): Promise<RunPreferences> {
  const layers = await query<unknown & object, Array<{ scope: string; values: unknown }> | null>("accountPreferences:layers", {
    actorClerkId,
    deviceId: "spectra-ai-harness",
  }).catch(() => null);
  const account = (layers ?? []).find((layer) => layer.scope === "account");
  const values = account?.values && typeof account.values === "object" ? (account.values as Record<string, unknown>) : {};
  const ai = values.ai && typeof values.ai === "object" ? (values.ai as Record<string, unknown>) : {};
  const provider = ai.runtime === "codex" || ai.runtime === "claude" ? ai.runtime : "spectra";
  const models = {
    ...(typeof ai.codexModel === "string" && ai.codexModel ? { codex: ai.codexModel } : {}),
    ...(typeof ai.claudeModel === "string" && ai.claudeModel ? { claude: ai.claudeModel } : {}),
  };
  const model = provider === "spectra" ? undefined : models[provider];
  return {
    permissions: layers ? readPermissionPrefs(values.ai) : DEFAULT_PERMISSION_PREFS,
    prepareWork: ai.prepareWork !== false,
    runtime: {
      provider,
      ...(model ? { model } : {}),
      // D7: Medium unless the person chose otherwise.
      reasoning: ai.thinking === "low" || ai.thinking === "high" ? ai.thinking : "medium",
      then: runtimeOrder(ai.runtimeThen),
      models,
    },
  };
}

/** A person asked, or a schedule began the run while no one may be at a computer. */
export type RunOrigin = "person" | "schedule";

/**
 * A schedule's run starts on Spectra's model: Claude Code and Codex need a
 * computer that is on (07, "Scheduled runs"). The person's permissions and
 * reasoning level stay theirs.
 */
export function preferencesForOrigin(preferences: RunPreferences, origin: RunOrigin | undefined): RunPreferences {
  if (origin !== "schedule") return preferences;
  const { model: _model, ...runtime } = preferences.runtime;
  return { ...preferences, runtime: { ...runtime, provider: "spectra", then: ["spectra"] } };
}

/** The runtime a conversation keeps (07, "Switching runtime"). */
export type ThreadRuntime = { provider: "spectra" | "codex" | "claude"; model?: string };

/**
 * The conversation's own runtime over the account default. A schedule still
 * starts on Spectra's model, and the account's fallback order stays.
 */
export function preferencesForThread(preferences: RunPreferences, runtime: ThreadRuntime | undefined, origin: RunOrigin | undefined): RunPreferences {
  if (!runtime || origin === "schedule") return preferences;
  const { model: _model, ...rest } = preferences.runtime;
  const model = runtime.provider === "spectra" ? undefined : runtime.model || preferences.runtime.models[runtime.provider];
  return { ...preferences, runtime: { ...rest, provider: runtime.provider, ...(model ? { model } : {}) } };
}

/** This thread's earlier turns, oldest first. Never another thread's. */
export type ThreadHistory = {
  /** What the model replays: the thread's notes, then its recent messages. */
  messages: HarnessMessage[];
  notes?: string;
  /** The messages after the notes, oldest first, for folding once the run is done. */
  unfolded: Array<HarnessMessage & { createdAt: number }>;
  /** What the thread's last reply had read and carries forward (course guides). */
  carriedReads?: CarriedRead[];
  /** The runtime that wrote the thread's last reply, when it was recorded. */
  lastRuntime?: string;
  /** Pictures sent earlier in the thread, newest first, for a runtime taking it over. */
  images?: Array<{ id: string; name: string; size: number }>;
  /** Sources earlier replies cited: a follow-up citing them again links them without a new search. */
  earlierSources?: RunSource[];
};

/** A saved source, as the reply's metadata holds it. */
function sourceFrom(value: unknown): RunSource | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = text(row.id);
  const title = text(row.title).slice(0, 200) || "Source";
  if (!id) return null;
  if (text(row.url).startsWith("http")) return { id, title, url: text(row.url) };
  if (text(row.workId)) return { id, title, workId: text(row.workId) };
  if (text(row.threadId)) return { id, title, threadId: text(row.threadId) };
  return null;
}

function carriedReadsFrom(value: unknown): CarriedRead[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-4).flatMap((entry) => {
    const row = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
    return typeof row.name === "string" && typeof row.arguments === "string" && row.arguments.length <= 2_000
      ? [{ name: row.name.slice(0, 80), arguments: row.arguments }]
      : [];
  });
}

/** How a reply's reads are told in the history: as the reply's own note, with when to trust it. */
export function readDigestNote(digest: string) {
  return `(What I read for this reply, in short. It is what was true then: use it when it still answers the question, and read again when you need more than this shows or it may have changed since.)\n${digest}`;
}

export const EMPTY_HISTORY: ThreadHistory = { messages: [], unfolded: [] };

/** The reply a broken-off run stands for in the history: what it had done and written before it stopped. */
export function brokeOffNote(left: Record<string, unknown>) {
  const work = Array.isArray(left.work) ? left.work.filter((step): step is string => typeof step === "string") : [];
  const words = typeof left.text === "string" ? left.text.trim() : "";
  return [
    "(My reply to this broke off before it finished, so nothing after this was said. If asked to carry on, continue from here: don't redo steps marked done unless their results are needed again.)",
    work.length ? `Steps I had taken:\n${work.map((step) => `- ${step}`).join("\n")}` : "",
    words ? `What I had written so far:\n${words}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function readThreadHistory(actorClerkId: string, threadId: string | undefined, runId: string): Promise<ThreadHistory> {
  if (!threadId) return EMPTY_HISTORY;
  const page = await query<unknown & object, { notes?: unknown; messages?: unknown } | null>("spectraThreads:agentHistory", {
    actorClerkId,
    threadId,
    limit: HISTORY_MESSAGES,
  }).catch(() => null);
  const unfolded: ThreadHistory["unfolded"] = [];
  let carriedReads: CarriedRead[] = [];
  let lastRuntime: string | undefined;
  const earlierSources: RunSource[] = [];
  const images: NonNullable<ThreadHistory["images"]> = [];
  const answersTold = new Set(rows(page?.messages).flatMap((message) => rows(message.answers).flatMap((answer) => (answer.kind === "approval" ? [] : [text(answer.toolCallId)]))));
  for (const message of rows(page?.messages)) {
    if (String(message.runId ?? "") === runId) continue;
    if (message.role === "assistant") carriedReads = carriedReadsFrom(message.carriedReads);
    if (message.role === "assistant" && text(message.answeredWith)) lastRuntime = text(message.answeredWith);
    if (message.role === "assistant" && Array.isArray(message.sources))
      for (const source of message.sources.map(sourceFrom)) if (source && !earlierSources.some((known) => known.id === source.id)) earlierSources.push(source);
    // Web pages the reply found but did not cite are in its note of what it read: citable too.
    if (message.role === "assistant" && typeof message.readDigest === "string")
      for (const match of message.readDigest.matchAll(/\[source ([^\]]+)\] (.+?) — (https?:\/\/[^\s;]+)/g))
        if (!earlierSources.some((known) => known.id === match[1])) earlierSources.push({ id: match[1]!, title: match[2]!.slice(0, 200), url: match[3]! });
    for (const file of rows(message.files))
      if (file.image === true && text(file.id)) images.unshift({ id: text(file.id), name: text(file.name) || "picture", size: Number(file.size) || 0 });
    const role = message.role === "assistant" ? "assistant" : message.role === "user" ? "user" : null;
    const content = text(message.content).trim();
    if (!role || !content) continue;
    const createdAt = typeof message.createdAt === "number" ? message.createdAt : 0;
    const add = (who: "user" | "assistant", words: string) => {
      const clean = words.trim();
      if (clean) unfolded.push({ role: who, content: clean.length > HISTORY_MESSAGE_CHARS ? `${clean.slice(0, HISTORY_MESSAGE_CHARS)}…` : clean, createdAt });
    };
    const files = rows(message.files).map((file) => attachedFileNote({ name: text(file.name) || "file", id: text(file.id) || undefined }));
    // A typed answer is told with its question, where the reply asked it.
    if (role === "user" && typeof message.answersInput === "string" && answersTold.has(message.answersInput)) {
      add("user", files.join("\n"));
      continue;
    }
    const asked = rows(message.answers).filter((answer) => answer.kind !== "approval" && text(answer.question));
    if (role === "assistant" && asked.length) {
      let from = 0;
      for (const answer of asked) {
        const at = Math.max(from, Math.min(content.length, Number(answer.textAt) || 0));
        add("assistant", `${content.slice(from, at)}\n\n${text(answer.question)}`);
        add("user", text(answer.label) || "(no answer)");
        from = at;
      }
      add("assistant", content.slice(from));
      continue;
    }
    // A reply's reads, in short, follow it: what was found then, to use again or to check again as the question needs.
    const digest = role === "assistant" && typeof message.readDigest === "string" ? message.readDigest.trim() : "";
    if (digest) {
      const words = content.length > HISTORY_MESSAGE_CHARS ? `${content.slice(0, HISTORY_MESSAGE_CHARS)}…` : content;
      unfolded.push({ role, content: `${words}\n\n${readDigestNote(digest)}`, createdAt });
      continue;
    }
    add(role, [content, ...files].join("\n"));
    // A run left at its question: what was asked stays part of the conversation.
    if (role === "user" && text(message.asked)) add("assistant", text(message.asked));
    // A run that broke off before replying: where it got to, so carrying on starts there and not from scratch.
    else if (role === "user" && message.brokeOff && typeof message.brokeOff === "object") add("assistant", brokeOffNote(message.brokeOff as Record<string, unknown>));
  }
  const notes = text(page?.notes).trim() || undefined;
  const replay = unfolded.map(({ role, content }) => ({ role, content }) as HarnessMessage);
  return {
    messages: notes ? [notesMessage(notes), ...replay] : replay,
    unfolded,
    ...(notes ? { notes } : {}),
    ...(carriedReads.length ? { carriedReads } : {}),
    ...(lastRuntime ? { lastRuntime } : {}),
    ...(images.length ? { images } : {}),
    ...(earlierSources.length ? { earlierSources: earlierSources.slice(-40) } : {}),
  };
}

/** What a runtime taking a conversation over gets again of its pictures (07, "The handoff packet"). */
export const HANDOFF_IMAGES = { count: 8, bytes: 20 * 1024 * 1024 };

/** The newest earlier pictures that fit the handoff's limits; the rest stay named in the history, for read_attachment. */
export function handoffImages(images: NonNullable<ThreadHistory["images"]>) {
  const chosen: typeof images = [];
  let bytes = 0;
  for (const image of images) {
    if (chosen.length >= HANDOFF_IMAGES.count) break;
    if (bytes + image.size > HANDOFF_IMAGES.bytes) continue;
    bytes += image.size;
    chosen.push(image);
  }
  return chosen;
}

/** A PDF this small is also given whole, for an AI that reads PDFs itself. */
const WHOLE_PDF_PAGES = 30;
const WHOLE_PDF_BYTES = 8 * 1024 * 1024;

/**
 * Attachments as model content parts. A PDF is its words and, when it has them,
 * pictures of its pages; the file itself goes along marked `also`, for the AI
 * that reads PDFs (which then needs no page pictures, marked `page`).
 */
/** `whole`: every word, for read_attachment, which pages through them itself. */
export function attachmentParts(attachments: PreparedAttachment[] | undefined, options: { whole?: boolean } = {}): HarnessContentPart[] {
  const parts: HarnessContentPart[] = [];
  const all = attachments ?? [];
  const url = (attachment: PreparedAttachment) => {
    const data = attachment.data?.trim();
    return data ? (data.startsWith("data:") ? data : `data:${attachment.mimeType};base64,${data}`) : "";
  };
  const pagesOf = (attachment: PreparedAttachment) =>
    attachment.id
      ? all
          .filter((page) => page.pageOf === attachment.id && page.data)
          .sort((one, other) => one.name.localeCompare(other.name, undefined, { numeric: true }))
      : [];
  for (const attachment of all) {
    const dataUrl = url(attachment);
    if (attachment.pageOf) {
      // Shown with its PDF; alone only when that is not here.
      if (all.some((other) => other.id === attachment.pageOf && !other.pageOf)) continue;
    }
    if (attachment.handling === "image" && dataUrl) {
      parts.push({ type: "text", text: `Attached image "${attachment.name}":` });
      parts.push({ type: "image_url", image_url: { url: dataUrl } });
      continue;
    }
    const extracted = attachment.extractedText?.trim();
    const pages = attachment.handling === "pdf" ? pagesOf(attachment) : [];
    if (extracted)
      parts.push({
        type: "text",
        text: options.whole
          ? `Attached file "${attachment.name}":\n${extracted}`
          : `Attached file "${attachment.name}":\n${extracted.length > ATTACHMENT_TEXT_CHARS
            ? `${extracted.slice(0, ATTACHMENT_TEXT_CHARS)}\n… (cut short at ${ATTACHMENT_TEXT_CHARS.toLocaleString("en")} of ${extracted.length.toLocaleString("en")} characters: read on with read_attachment {file: "${attachment.name}", from: ${ATTACHMENT_TEXT_CHARS}})`
            : extracted}`,
      });
    const only = !extracted && !pages.length;
    const whole =
      attachment.handling === "pdf" && Boolean(dataUrl) &&
      (only || ((attachment.pageCount ?? 0) <= WHOLE_PDF_PAGES && attachment.size <= WHOLE_PDF_BYTES));
    if (whole) parts.push({ type: "file", file: { filename: attachment.name, file_data: dataUrl }, ...(only ? {} : { also: true as const }) });
    if (pages.length) {
      parts.push({ type: "text", text: `The pages of "${attachment.name}"${(attachment.pageCount ?? 0) > pages.length ? ` (the first ${pages.length} of ${attachment.pageCount})` : ""}, to see what its words leave out:` });
      for (const page of pages) parts.push({ type: "image_url", image_url: { url: url(page) }, ...(whole ? { page: true as const } : {}) });
    }
    if (extracted || pages.length || whole) continue;
    if (typeof attachment.extractedText === "string") parts.push({ type: "text", text: `Attached file "${attachment.name}" was read and has no text in it.` });
    else parts.push({ type: "text", text: `Attached file "${attachment.name}" could not be read.` });
  }
  return parts;
}

/** What is always loaded of Spectra's notes about the user. One small read. */
export async function readMemoryHead(actorClerkId: string, placeId?: string): Promise<MemoryHead> {
  const head = await query<unknown & object, MemoryHead>("spectraMemory:head", { actorClerkId, ...(placeId ? { placeId } : {}) }).catch(() => null);
  return head ?? { enabled: false, about: "", preferences: "", topics: [] };
}

export async function readBridgeStatus(actorClerkId: string, now: number) {
  const devices = await query<unknown & object, unknown>("bridge:devices", { actorClerkId }).catch(() => null);
  if (!Array.isArray(devices)) return undefined;
  const paired = rows(devices);
  if (!paired.length) return "not set up";
  const online = paired.filter((device) => typeof device.lastSeenAt === "number" && now - device.lastSeenAt < BRIDGE_ONLINE_MS);
  const names = (online.length ? online : paired).map((device) => text(device.name).trim() || "a computer").slice(0, 3);
  return `${online.length ? "online" : "offline"} (${names.join(", ")})`;
}

/**
 * The user's workspaces (their classes and projects), most active first, so
 * Spectra can file a work or a conversation where it belongs without a search.
 */
export async function readPlaces(actorClerkId: string, hereId?: string) {
  const workspaces = await query<unknown & object, unknown>("spectraWorkspaces:list", { actorClerkId, limit: PLACES }).catch(() => null);
  if (!Array.isArray(workspaces)) return { places: [] as EnvironmentPlace[] };
  const places = rows(workspaces)
    .filter((workspace) => workspace.accessLevel === "modify")
    .map((workspace): EnvironmentPlace => {
      const syllabus = workspace.syllabus && typeof workspace.syllabus === "object" ? workspace.syllabus as Record<string, unknown> : null;
      return {
        id: String(workspace._id),
        title: text(workspace.title).trim().slice(0, 120) || "Untitled",
        ...(text(syllabus?.id) ? { syllabus: {
          id: text(syllabus!.id),
          ...(syllabus!.level === "SL" || syllabus!.level === "HL" ? { level: syllabus!.level } : {}),
        } } : {}),
        // A class is marked by the student, or by coming from one of their ManageBac classes.
        ...((typeof workspace.isClass === "boolean" ? workspace.isClass : workspace.starterKey === "managebac-class") ? { isClass: true } : {}),
      };
    });
  const here = hereId ? places.find((place) => place.id === hereId) : undefined;
  return { places, ...(here ? { here } : {}) };
}

export type EnvironmentRequest = RunPointers & {
  actorClerkId: string;
  surface?: string;
  /** The workspace this conversation belongs to, when it has one. */
  workspaceId?: string;
  attachments?: PreparedAttachment[];
  now?: number;
};

/**
 * A line about each pointed-at work: its summary and what it is about in
 * words, from its index. Never its content: the model reads what it needs.
 */
async function describePointers(actorClerkId: string, items: EnvironmentPointer[]) {
  if (!items.length) return items;
  const described = await query<unknown & object, Array<{ id: string; summary?: string; about?: string }> | null>(
    "spectraArtifacts:describeForAgent",
    { actorClerkId, artifactIds: [...new Set(items.map((item) => item.id))] },
  ).catch(() => null);
  if (!Array.isArray(described)) return items;
  const byId = new Map(described.map((entry) => [entry.id, entry]));
  return items.map((item) => {
    const entry = byId.get(item.id);
    return entry
      ? { ...item, ...(entry.summary ? { summary: entry.summary } : {}), ...(entry.about ? { about: entry.about } : {}) }
      : item;
  });
}

/** What the user worked on last, so a request that names one of these needs no search. */
async function readRecentWorks(actorClerkId: string): Promise<EnvironmentRecentWork[]> {
  const page = await query<unknown & object, { page?: unknown } | null>("orgTree:quickViewPage", {
    actorClerkId,
    view: "recent",
    kinds: ["work"],
    paginationOpts: { numItems: 12, cursor: null },
  }).catch(() => null);
  const rows = Array.isArray(page?.page) ? (page.page as Array<Record<string, unknown>>) : [];
  return rows.flatMap((row) => {
    const id = text(row.sourceId);
    if (!id) return [];
    const path = Array.isArray(row.parentPath) ? row.parentPath.filter((entry): entry is string => typeof entry === "string") : [];
    return [{ id, type: text(row.typeKey), title: text(row.name) || "Untitled", ...(path.length ? { location: path.join(" / ") } : {}) }];
  });
}

/** What Spectra has proposed and they haven't answered, so it can be accepted in words or built on. */
async function readProposals(actorClerkId: string): Promise<NonNullable<EnvironmentInput["proposals"]>> {
  const waiting = await query<unknown & object, ProposalRead[] | null>("proposals:pending", { actorClerkId }).catch(() => null);
  return (Array.isArray(waiting) ? waiting : []).map((each) => ({
    id: each.proposalId,
    title: each.title.slice(0, 120),
    places: each.places.flatMap((place) => (place.isNew && place.key ? [{ name: place.name.slice(0, 80), into: proposedRef(each.proposalId, place.key) }] : [])),
  }));
}

/** Who the user is: their name, role and school, the classes they take, and the language they chose. */
function userLine(me: { name?: string; role?: string; school?: string | null; locale?: string | null }, places: EnvironmentPlace[]) {
  const subjects = places.filter((place) => place.isClass).map((place) => place.title).slice(0, 12);
  let language: string | undefined;
  if (me.locale) {
    try {
      language = new Intl.DisplayNames(["en"], { type: "language" }).of(me.locale) ?? me.locale;
    } catch {
      language = me.locale;
    }
  }
  return {
    ...(me.name ? { name: me.name } : {}),
    ...(me.role ? { role: me.role } : {}),
    ...(me.school ? { school: me.school } : {}),
    ...(subjects.length ? { subjects } : {}),
    ...(language ? { language } : {}),
  };
}

export async function buildEnvironment(request: EnvironmentRequest): Promise<Omit<EnvironmentInput, "permissions" | "timeZone">> {
  const now = request.now ?? Date.now();
  const pointed = [...(request.open ?? []), ...(request.references ?? [])];
  const [me, memory, bridge, places, described, recent, proposals] = await Promise.all([
    query<unknown & object, { name?: string; role?: string; school?: string | null; locale?: string | null; operator?: boolean } | null>("identity:profile", {
      actorClerkId: request.actorClerkId,
    }).catch(() => null),
    readMemoryHead(request.actorClerkId, request.workspaceId),
    readBridgeStatus(request.actorClerkId, now),
    readPlaces(request.actorClerkId, request.workspaceId),
    describePointers(request.actorClerkId, pointed),
    readRecentWorks(request.actorClerkId),
    readProposals(request.actorClerkId),
  ]);
  const describedById = new Map(described.map((item) => [item.id, item]));
  const withDescription = (items: EnvironmentPointer[] | undefined) =>
    (items ?? []).map((item) => describedById.get(item.id) ?? item);
  const first = request.open?.[0];
  const page =
    text(request.currentView).trim().slice(0, 200) ||
    (first ? `Editing ${first.type} "${first.title}"` : request.surface === "workspace" ? "Workspace" : "Chat");
  return {
    now,
    ...(me ? { user: userLine(me, places.places) } : {}),
    page,
    app: {
      schoolAdmin: me?.role === "school_admin",
      operator: me?.operator === true,
      hasSchool: Boolean(me?.school),
      desktop: Boolean(bridge && bridge !== "not set up"),
    },
    ...(request.open?.length ? { open: withDescription(request.open) } : {}),
    ...(request.selection ? { selection: request.selection } : {}),
    ...(request.references?.length ? { references: withDescription(request.references) } : {}),
    ...(request.tray?.length ? { tray: request.tray } : {}),
    ...(request.work ? { work: request.work } : {}),
    ...(bridge ? { bridge } : {}),
    ...(recent.length ? { recent } : {}),
    ...(proposals.length ? { proposals } : {}),
    ...(places.places.length ? { places: places.places } : {}),
    ...(places.here ? { here: places.here } : {}),
    ...(memory.about || memory.preferences || memory.topics.length ? { memory } : {}),
    ...(request.attachments?.length ? { attachments: request.attachments.filter((attachment) => !attachment.pageOf).map((attachment) => attachment.name) } : {}),
  };
}

const REFRESH_EVERY_MS = 60_000;

/**
 * What changes while a run works: whether the person's computer is online.
 * Read at most once a minute between the model's turns; null when nothing
 * changed, so the system prompt (and the provider's cache of it) stays.
 */
export function environmentRefresher(actorClerkId: string, start: Pick<EnvironmentInput, "bridge" | "app">, clock: () => number = Date.now) {
  let current = start;
  let lastRead = clock();
  return async (): Promise<Pick<EnvironmentInput, "bridge" | "app"> | null> => {
    if (clock() - lastRead < REFRESH_EVERY_MS) return null;
    lastRead = clock();
    const bridge = await readBridgeStatus(actorClerkId, lastRead);
    if (bridge === current.bridge) return null;
    current = { bridge, ...(current.app ? { app: { ...current.app, desktop: Boolean(bridge && bridge !== "not set up") } } : {}) };
    return current;
  };
}
