import type { ProposalRead } from "../../../../../../convex/proposals";
import type { MemoryHead } from "../../../../../../shared/memory-files";
import { proposedRef } from "../../../../../../shared/proposals";
import type { RunSource } from "@/features/spectra/ai/harness/sources";
import { readPermissionPrefs, UNREAD_PERMISSION_PREFS, type PermissionPrefs } from "@/features/spectra/ai/harness/permissions";
import type { EnvironmentInput, EnvironmentPlace, EnvironmentPointer, EnvironmentRecentWork } from "@/features/spectra/ai/harness/prompt";
import { attachedFileNote, notesMessage } from "@/features/spectra/ai/harness/compaction";
import type { CarriedRead, HarnessContentPart, HarnessMessage } from "@/features/spectra/ai/harness/types";
import { newerFamilies, SHIPPED_FAMILIES } from "../../../../../../shared/model-families";
import { answerOrder, cheapest, MAKER_NAME, modelFor, offersOf, onPlan, PLAN_MAKERS, readModelSettings, writeChoice, type Choice, type FamilyList, type KnownModel, type Maker, type ModelSettings, type Standings } from "../../../../../../shared/models";
import type { Missed } from "@/features/spectra/ai/harness/session-runtime";
import { handoverTokens, runsByOthers, withinHandover, withThoughts } from "@/features/spectra/ai/harness/handover";
import { readAnswerer, readInsteadOf, type Answerer, type InsteadOf } from "../../../../../../shared/model-switch";
import type { Answerable, ChosenRuntime } from "@/features/spectra/ai/harness/who-answers";
import { thinkingLevel, type ThinkingChoices } from "@/features/spectra/ai/thinking-levels";
import type { PreparedAttachment, RunPointers } from "./contract";
import { rows } from "./effects";
import { askedAgain, query } from "./io";

/*
 * What Spectra knows at the start of a run: who the user is, where they are,
 * what is open and what they pointed at (titles, summaries and what each is
 * about, never content), their Bridge and permission choices, a short index
 * of what they asked Spectra to remember, and this thread's past: its running
 * notes and recent turns. Nothing about the content on screen is injected:
 * the model searches and reads. Every read is best effort and they all run
 * in parallel: missing context never fails a run.
 */

/** One message, so that a single pasted book doesn't fill the thread; the whole is still looked up in it. */
const HISTORY_MESSAGE_CHARS = 40_000;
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
  /** Settings, Models. */
  models: ModelSettings;
  /** What their plans offer and have left, and the families there are. */
  known: Known;
  thinking: ThinkingChoices;
  /** Whether Spectra may work ahead on a work by itself. */
  prepareWork: boolean;
  /** Who answers, worked out from them. */
  runtime: ChosenRuntime;
};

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

/** The stored thinking levels, with anything that isn't one left out. */
export function thinkingChoices(ai: Record<string, unknown>): ThinkingChoices {
  const level = (value: unknown): value is string => typeof value === "string" && /^[a-z]{1,16}$/.test(value);
  const each = ai.thinkingFor && typeof ai.thinkingFor === "object" ? Object.entries(ai.thinkingFor).filter((entry): entry is [string, string] => level(entry[1])) : [];
  return { ...(level(ai.thinking) ? { thinking: ai.thinking } : {}), ...(each.length ? { thinkingFor: Object.fromEntries(each) } : {}) };
}

type Known = { standings: Standings; families: FamilyList };

/** Who answers, from a choice: the model it means now, who follows it, and who is used up. */
export function runtimeOf(choice: Choice, preferences: Pick<RunPreferences, "models" | "known" | "thinking">, { simple, now = Date.now() }: { simple?: boolean; now?: number } = {}): ChosenRuntime {
  const { models: settings, known, thinking } = preferences;
  const { standings, families: list } = known;
  const offers = offersOf(standings);
  const answerable = (model: KnownModel, { level }: Choice): Answerable => ({
    maker: model.maker,
    name: model.name,
    ...(model.id ? { model: model.id } : {}),
    ...(model.family ? { family: model.family } : {}),
    level: level ?? thinkingLevel(thinking, model.maker, model.id, model.levels),
    ...(simple && !onPlan(model.maker) ? { simple: true as const } : {}),
  });
  const { order, skipped, missing } = answerOrder({ choice, settings, standings, now, list });
  const wanted = modelFor(choice, offers, list);
  const family = choice.family && onPlan(choice.maker) ? list.makers[choice.maker].families.find((each) => each.id === choice.family) : undefined;
  return {
    provider: choice.maker,
    ...(wanted?.id ? { model: wanted.id } : {}),
    // D7: Medium unless the person chose otherwise.
    reasoning: (!onPlan(choice.maker) && choice.level ? choice.level : thinkingLevel(thinking, "spectra")) as "low" | "medium" | "high",
    order: order.map((each) => answerable(each.model, each.choice)),
    chosen: answerable(wanted ?? { maker: choice.maker, name: family?.name ?? MAKER_NAME[choice.maker] }, choice),
    choice: writeChoice(choice),
    ...(missing ? { missing } : {}),
    ...(skipped.length ? { skipped: skipped.map((each) => ({ who: answerable(each.model, each.choice), until: each.until })) } : {}),
    small: Object.fromEntries(
      PLAN_MAKERS.flatMap((maker) => {
        const id = modelFor(cheapest(maker, offers, list), offers, list)?.id;
        return id ? [[maker, id]] : [];
      }),
    ),
  };
}

/** The account's settings a run obeys: one read for all of them. */
export async function readRunPreferences(actorClerkId: string): Promise<RunPreferences> {
  const [layers, plans] = await Promise.all([
    askedAgain(() => query<unknown & object, Array<{ scope: string; values: unknown }> | null>("accountPreferences:layers", { actorClerkId, deviceId: "spectra-ai-harness" })).catch(() => null),
    query<unknown & object, { standings?: Standings; families?: string | null } | null>("aiModels:mine", { actorClerkId }).catch(() => null),
  ]);
  const account = (layers ?? []).find((layer) => layer.scope === "account");
  const values = account?.values && typeof account.values === "object" ? (account.values as Record<string, unknown>) : {};
  const ai = values.ai && typeof values.ai === "object" ? (values.ai as Record<string, unknown>) : {};
  const models = readModelSettings(ai);
  const known: Known = { standings: plans?.standings ?? {}, families: newerFamilies(SHIPPED_FAMILIES, plans?.families) };
  const read = { models, known, thinking: thinkingChoices(ai) };
  return {
    permissions: layers ? readPermissionPrefs(values.ai) : UNREAD_PERMISSION_PREFS,
    prepareWork: ai.prepareWork !== false,
    ...read,
    runtime: runtimeOf(models.main, read),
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
  return { ...preferences, runtime: runtimeOf({ maker: "spectra" }, { ...preferences, models: { ...preferences.models, atLimit: [] } }) };
}

/**
 * The conversation's own choice over the account default. A schedule still
 * starts on Spectra's model, and the account's order at a limit stays.
 */
export function preferencesForThread(preferences: RunPreferences, choice: Choice | undefined, origin: RunOrigin | undefined, simple?: boolean): RunPreferences {
  if (!choice || origin === "schedule") return preferences;
  return { ...preferences, runtime: runtimeOf(choice, preferences, { simple }) };
}

/** This thread's earlier turns, oldest first. Never another thread's. */
export type ThreadHistory = {
  /** What the model replays: the thread's notes, then its recent messages. */
  messages: HarnessMessage[];
  notes?: string;
  /** The messages after the notes, oldest first, for folding once the run is done. */
  unfolded: Array<HarnessMessage & { createdAt: number; /** The saved message it comes from. */ id?: string; /** The run it belongs to, and for a reply which runtime wrote it. */ runId?: string; by?: string }>;
  /** The same as the AI that answers now is told it: with what another one thought on the way to its newest replies. */
  told?: ThreadHistory["unfolded"];
  /** What the thread's last reply had read and carries forward (course guides). */
  carriedReads?: CarriedRead[];
  /** The maker of the AI that wrote the thread's last reply, when it was recorded. */
  lastRuntime?: string;
  /** Who that was, and whose place it took. A reply from before that was kept has only its maker. */
  lastAnswered?: { who: Answerer; instead?: InsteadOf };
  /** Pictures sent earlier in the thread, newest first, for a runtime taking it over. */
  images?: Array<{ id: string; name: string; size: number; at?: number }>;
  /** Sources earlier replies cited: a follow-up citing them again links them without a new search. */
  earlierSources?: RunSource[];
  /** Many of its messages were read one by one: they are written down together after the run (convex/threadHistory.ts). */
  long?: boolean;
};

/** A saved source, as the reply's metadata holds it. */
function sourceFrom(value: unknown): RunSource | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = text(row.id);
  const title = text(row.title).slice(0, 200) || "Source";
  if (!id) return null;
  if (text(row.url).startsWith("http")) return { id, title, url: text(row.url), ...(text(row.picture) ? { picture: text(row.picture) } : {}) };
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
  const page = await query<unknown & object, { notes?: unknown; messages?: unknown; long?: unknown } | null>("threadHistory:read", { actorClerkId, threadId }).catch(() => null);
  const unfolded: ThreadHistory["unfolded"] = [];
  let carriedReads: CarriedRead[] = [];
  let lastRuntime: string | undefined;
  let lastAnswered: ThreadHistory["lastAnswered"];
  const earlierSources: RunSource[] = [];
  const images: NonNullable<ThreadHistory["images"]> = [];
  const answersTold = new Set(rows(page?.messages).flatMap((message) => rows(message.answers).flatMap((answer) => (answer.kind === "approval" ? [] : [text(answer.toolCallId)]))));
  for (const message of rows(page?.messages)) {
    if (String(message.runId ?? "") === runId) continue;
    if (message.role === "assistant") carriedReads = carriedReadsFrom(message.carriedReads);
    if (message.role === "assistant" && text(message.answeredWith)) lastRuntime = text(message.answeredWith);
    if (message.role === "assistant") {
      const who = readAnswerer(message.answeredBy);
      const instead = readInsteadOf(message.insteadOf);
      lastAnswered = who ? { who, ...(instead ? { instead } : {}) } : undefined;
    }
    if (message.role === "assistant" && Array.isArray(message.sources))
      for (const source of message.sources.map(sourceFrom)) if (source && !earlierSources.some((known) => known.id === source.id)) earlierSources.push(source);
    // Web pages the reply found but did not cite are in its note of what it read: citable too.
    if (message.role === "assistant" && typeof message.readDigest === "string")
      for (const match of message.readDigest.matchAll(/\[source ([^\]]+)\] (.+?) — (https?:\/\/[^\s;]+)/g))
        if (!earlierSources.some((known) => known.id === match[1])) earlierSources.push({ id: match[1]!, title: match[2]!.slice(0, 200), url: match[3]! });
    for (const file of rows(message.files))
      if (file.image === true && text(file.id)) images.unshift({ id: text(file.id), name: text(file.name) || "picture", size: Number(file.size) || 0, ...(typeof message.createdAt === "number" ? { at: message.createdAt } : {}) });
    const role = message.role === "assistant" ? "assistant" : message.role === "user" ? "user" : null;
    const content = text(message.content).trim();
    if (!role || !content) continue;
    const createdAt = typeof message.createdAt === "number" ? message.createdAt : 0;
    const from = { createdAt, ...(text(message.id) ? { id: text(message.id) } : {}), ...(message.runId ? { runId: String(message.runId) } : {}), ...(role === "assistant" && text(message.answeredWith) ? { by: text(message.answeredWith) } : {}) };
    const add = (who: "user" | "assistant", words: string) => {
      const clean = words.trim();
      if (clean) unfolded.push({ role: who, content: clean.length > HISTORY_MESSAGE_CHARS ? `${clean.slice(0, HISTORY_MESSAGE_CHARS)}…` : clean, ...from });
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
      unfolded.push({ role, content: `${words}\n\n${readDigestNote(digest)}`, ...from });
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
    ...(page?.long === true ? { long: true } : {}),
    ...(notes ? { notes } : {}),
    ...(carriedReads.length ? { carriedReads } : {}),
    ...(lastRuntime ? { lastRuntime } : {}),
    ...(lastAnswered ? { lastAnswered } : {}),
    ...(images.length ? { images } : {}),
    ...(earlierSources.length ? { earlierSources: earlierSources.slice(-40) } : {}),
  };
}

/**
 * What was said in the thread after a message a kept conversation has heard,
 * for it to catch up on: also what another AI answered meanwhile, by its name.
 * Null when that message isn't here any more.
 */
export function saidSince(history: ThreadHistory, heard: { throughMessageId: string; provider: string }): Missed[] | null {
  const said = history.told ?? history.unfolded;
  const last = said.findLastIndex((message) => message.runId === heard.throughMessageId);
  if (last < 0) return null;
  const others = (message: ThreadHistory["unfolded"][number]) => message.role === "assistant" && message.by !== undefined && message.by !== heard.provider;
  // It heard the question, and another one finished the answer.
  const missed = said.filter((message, index) => index > last || (message.runId === heard.throughMessageId && others(message)));
  return withinHandover(missed, handoverTokens(ROOM_THERE)).map((message) => ({ role: message.role, content: message.content, ...("by" in message && others(message as (typeof said)[number]) ? { by: message.by } : {}) }) as Missed);
}

/** The least any model of a program can take in at once. */
const ROOM_THERE = 200_000;

/**
 * The thread's past for the AI that answers now. One that wasn't here before,
 * or whose own conversation is gone, gets it within the handover's budget
 * (handover.ts), and what another one thought on the way to its newest replies.
 */
export async function forAnswerer(history: ThreadHistory, now: { actorClerkId: string; threadId?: string; maker: Maker; room: number }): Promise<ThreadHistory> {
  const { actorClerkId, threadId, maker, room } = now;
  const others = runsByOthers(history.unfolded, maker);
  const thoughts = others.length && threadId ? await query<unknown & object, Array<{ runId: string; thought: string }>>("threadSteps:thoughts", { actorClerkId, threadId, runIds: others }).catch(() => []) : [];
  const told = thoughts.length ? withThoughts(history.unfolded, new Map(thoughts.map(({ runId, thought }) => [runId, thought]))) : history.unfolded;
  // Spectra AI going on with its own chat reads all of it, always the same way: what it read before costs next to nothing again.
  const takesOver = onPlan(maker) || (history.lastRuntime !== undefined && history.lastRuntime !== maker);
  if (!takesOver) return history;
  const replay = withinHandover(told, handoverTokens(room)).map(({ role, content }) => ({ role, content }) as HarnessMessage);
  return { ...history, told, messages: history.notes ? [notesMessage(history.notes), ...replay] : replay };
}

/** What a runtime taking a conversation over gets again of its pictures (07, "Switching runtime"). */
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
    const pages = pagesOf(attachment);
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
      if (attachment.handling === "text") parts.push({ type: "text", text: `"${attachment.name}" as it looks:` });
      else parts.push({ type: "text", text: `The pages of "${attachment.name}"${(attachment.pageCount ?? 0) > pages.length ? ` (the first ${pages.length} of ${attachment.pageCount})` : ""}, to see what its words leave out:` });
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
    (first ? `Editing ${first.type} "${first.title}"` : request.surface === "workspace" ? "Space" : "Chat");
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
