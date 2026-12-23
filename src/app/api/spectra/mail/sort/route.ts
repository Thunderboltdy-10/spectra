import { NextResponse, type NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { callSpectraModel } from "@/features/spectra/ai/harness/model";
import { countedSideWork, mayUseAi } from "@/features/spectra/ai/side-usage";
import { readLanes, sortable, sortPrompt, SNIPPET_CHARS, SORT_BATCH, type SortableEmail } from "@/features/spectra/mail/sorting";

/*
 * "Sort my inbox with AI" (docs/workspace/05-mail.md, "AI and Mail"): the
 * page sends the headers and first 200 characters of new emails, only when
 * the person switched sorting on. Emails sorted before are skipped, and so is
 * the inbox from before sorting started past its newest few (SORT_BACKLOG);
 * the rest go to the daily model in one call, and their lanes are kept for 30 days.
 * It counts in the person's month like their runs; once that is used, new
 * emails stay unsorted until the 1st.
 */

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    await requireAccount();
    const body = (await request.json().catch(() => ({}))) as { mailboxId?: unknown; emails?: unknown };
    const mailboxId = typeof body.mailboxId === "string" ? body.mailboxId : "";
    const emails = (Array.isArray(body.emails) ? body.emails : []).slice(0, SORT_BATCH).flatMap((entry): SortableEmail[] => {
      const row = entry as Record<string, unknown>;
      if (typeof row.id !== "string") return [];
      return [{
        id: row.id.slice(0, 400), from: String(row.from ?? "").slice(0, 200), subject: String(row.subject ?? "").slice(0, 300),
        snippet: String(row.snippet ?? "").slice(0, SNIPPET_CHARS), receivedAt: Number(row.receivedAt) || Date.now(),
      }];
    });
    if (!mailboxId || !emails.length) return NextResponse.json({ ok: true, sorted: 0 });
    const seen = new Set(await convexQuery<{ mailboxId: string; messageIds: string[] }, string[]>("mail:sortedAlready", { mailboxId, messageIds: emails.map((email) => email.id) }));
    const window = await convexQuery<{ mailboxId: string }, { on: boolean; since: number; backlogLeft: number }>("mail:sortingWindow", { mailboxId });
    if (!window.on) return NextResponse.json({ ok: true, sorted: 0 });
    const fresh = sortable(emails.filter((email) => !seen.has(email.id)), window.since, window.backlogLeft);
    if (!fresh.length) return NextResponse.json({ ok: true, sorted: 0 });
    if (!(await mayUseAi())) return NextResponse.json({ ok: true, sorted: 0 });
    const turn = await countedSideWork(() => callSpectraModel({
      messages: sortPrompt(fresh),
      reasoning: "none",
      purpose: "daily",
      maxTokens: 600,
      responseFormat: { type: "json_object" },
      signal: request.signal,
      title: "Spectra inbox sorting",
    }));
    const lanes = readLanes(turn.text, fresh.length);
    await convexMutation("mail:keepDigest", {
      mailboxId,
      rows: fresh.map((email, index) => ({ messageId: email.id, from: email.from, subject: email.subject, snippet: email.snippet, lane: lanes[index]!, receivedAt: email.receivedAt })),
    });
    return NextResponse.json({ ok: true, sorted: fresh.length });
  }, request);
}
