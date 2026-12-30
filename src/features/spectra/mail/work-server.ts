import "server-only";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { nextDay, zonedDay, zonedInstant } from "../../../../shared/zoned-time";
import { callSpectraModel } from "../ai/harness/model";
import { countedSideWork, mayUseAi } from "../ai/side-usage";
import { calendarItemFromWire } from "../calendar/domain/model";
import { readMemory } from "../today/brief-server";
import { answerPrompt, readAnswer, type AnswerAbout, type EmailToAnswer } from "./answering";
import { readAnswers, readLanes, sortForAnswersPrompt, sortPrompt, type SortableEmail } from "./sorting";

/*
 * Going through someone's new email while they are away, as them
 * (docs/workspace/05-mail.md, "Mail in the background"): one call sorts what
 * came in, and each email that clearly expects an answer gets one written. It
 * works from the copies kept in Spectra. Nothing here reaches the provider.
 */

type Run = { timeZone: string; lease: string; signal: AbortSignal };
type ToSort = Array<{ mailboxId: string; replies: boolean; emails: Array<SortableEmail & { messageId: string }> }>;
type ToAnswer = Array<EmailToAnswer & { mailboxId: string; messageId: string }>;
type Row = Record<string, unknown>;

const spend = async (lease: string) => (await convexMutation<object, { go: boolean }>("backgroundWork:spend", { kind: "mail", lease })).go;

export async function goThroughMail({ timeZone, lease, signal }: Run) {
  const inboxes = await convexQuery<object, ToSort>("mailWork:toSort", {});
  const emails = inboxes.flatMap((box) => box.emails.map((email) => ({ ...email, mailboxId: box.mailboxId, replies: box.replies })));
  // What a run before this one had no room for is still answered.
  if (!emails.length) return { sorted: 0, answered: await writeAnswers(timeZone, lease, signal) };
  if (!(await mayUseAi()) || !(await spend(lease))) return { sorted: 0, answered: 0 };
  const answers = emails.some((email) => email.replies);
  const turn = await countedSideWork(() =>
    callSpectraModel({ messages: answers ? sortForAnswersPrompt(emails) : sortPrompt(emails), reasoning: "none", purpose: "daily", maxTokens: 900, responseFormat: { type: "json_object" }, signal, title: "Spectra inbox sorting" }),
  );
  const lanes = readLanes(turn.text, emails.length);
  const expects = answers ? readAnswers(turn.text, emails.length) : [];
  for (const box of inboxes) {
    const rows = emails.flatMap(({ messageId, from, subject, snippet, receivedAt, mailboxId }, at) =>
      mailboxId === box.mailboxId ? [{ messageId, from, subject, snippet, lane: expects[at] ? ("needs_you" as const) : lanes[at]!, ...(expects[at] && box.replies ? { answer: true } : {}), receivedAt }] : [],
    );
    if (rows.length) await convexMutation("mail:keepDigest", { mailboxId: box.mailboxId, rows });
  }
  return { sorted: emails.length, answered: answers ? await writeAnswers(timeZone, lease, signal) : 0 };
}

/** A few at a time; an inbox that needs more than these has them written with the next news. */
const ROUNDS = 3;

async function writeAnswers(timeZone: string, lease: string, signal: AbortSignal) {
  let answered = 0;
  let about: AnswerAbout | undefined;
  for (let round = 0; round < ROUNDS; round += 1) {
    const waiting = await convexQuery<object, ToAnswer>("mailWork:toAnswer", {});
    if (!waiting.length || !(await mayUseAi()) || !(await spend(lease))) break;
    about ??= await whoTheyAre(timeZone);
    answered += await answerThese(waiting, about, signal);
  }
  return answered;
}

async function answerThese(waiting: ToAnswer, about: AnswerAbout, signal: AbortSignal) {
  const written = await Promise.all(
    waiting.map(async ({ mailboxId, messageId, ...email }) => {
      const turn = await countedSideWork(() =>
        callSpectraModel({ messages: answerPrompt(email, about), reasoning: "low", purpose: "daily", maxTokens: 2_500, responseFormat: { type: "json_object" }, signal, title: "Spectra answer to an email" }),
      );
      return convexMutation<object, boolean>("mailWork:keepReply", { mailboxId, messageId, ...readAnswer(turn.text) });
    }),
  );
  return written.filter(Boolean).length;
}

const optional = <T,>(read: Promise<T>, fallback: T) => read.catch(() => fallback);
const rows = (value: unknown, key: string): Row[] => {
  const inner = value && typeof value === "object" ? (value as Row)[key] : undefined;
  return Array.isArray(inner) ? (inner as Row[]) : [];
};

/** What an answer may rest on: who they are, when they are busy and what they are doing. */
async function whoTheyAre(timeZone: string): Promise<AnswerAbout> {
  const today = zonedDay(Date.now(), timeZone);
  const from = zonedInstant(today, "00:00", timeZone);
  const [memory, calendar, units] = await Promise.all([
    optional(readMemory(), ""),
    optional(convexQuery<object, unknown>("calendar:overview", { from, to: zonedInstant(nextDay(today, 14), "00:00", timeZone) }), null),
    optional(convexQuery<object, Array<{ title?: string; dueDay?: string; status?: string }>>("workUnits:list", {}), []),
  ]);
  const when = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return {
    today,
    memory,
    calendar: rows(calendar, "items")
      .map(calendarItemFromWire)
      .filter((item) => item.status === "active" && item.startAt !== undefined)
      .map((item) => `${item.allDay ? zonedDay(item.startAt!, timeZone) : when.format(item.startAt!)}: ${item.title}`),
    works: units.filter((unit) => unit.status === "active" && unit.title).map((unit) => `${unit.title}${unit.dueDay ? `, due ${unit.dueDay}` : ""}`),
  };
}
