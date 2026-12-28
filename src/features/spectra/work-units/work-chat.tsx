"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { WorkingMark } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import { formatRelativeTime } from "../components/spectra-view-model";
import { requestSpectra } from "../data/request";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import { useSideThread } from "../island/side-thread";
import { useWorkChat } from "./use-work-chat";
import type { WorkUnitRead } from "./work-unit-model";

/*
 * What a work's page says of its conversations (docs/product/WORK.md, "One
 * chat"). The chat itself is beside the page and in the island, so the page
 * holds no copy of it: only the way back to it while it is closed, whoever is
 * helping right now, and at the foot, folded, what was said before.
 */

const useAbout = (unit: WorkUnitRead) => useQuery(api.workChats.about, useAuthedArgs({ workUnitId: String(unit.workUnitId) }));

/** Opens the chat beside the page. Not there while it is open already. */
export function OpenChat({ unit }: { unit: WorkUnitRead }) {
  const chat = useWorkChat();
  const beside = useSideThread().thread?.threadId;
  const main = useAbout(unit)?.main;
  if (beside && beside === String(unit.mainThreadId)) return null;
  return (
    <button type="button" className="work-page-chat" onClick={() => void chat.open(String(unit.workUnitId))}>
      <Icon name="conversations" size={15} />
      {main?.messageCount && main.lastMessageAt ? `Open its chat, ${formatRelativeTime(main.lastMessageAt)}` : "Open its chat"}
    </button>
  );
}

/** Who is helping in it right now, and with what. Nothing at any other time. */
export function HelpingNow({ unit }: { unit: WorkUnitRead }) {
  const about = useAbout(unit);
  const chat = useWorkChat();
  const working = about?.helpers.filter((helper) => helper.state === "working") ?? [];
  if (!working.length) return null;
  return (
    <div className="work-chat" role="status">
      {working.map((helper) => (
        <div key={helper.threadId} className="work-chat-helping">
          <WorkingMark />
          <button type="button" className="work-chat-open" onClick={() => chat.show(String(helper.threadId))}>
            <b>{helper.name}</b> {helper.about ?? "is working on a part of this"}
          </button>
          {helper.runId && helper.executionId ? (
            <button type="button" className="work-page-forget" onClick={() => void stopHelper(String(helper.runId), helper.executionId!)}>
              Stop
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** Conversations from before and what helpers did, one folded list at the page's foot. */
export function SaidBefore({ unit }: { unit: WorkUnitRead }) {
  const [open, setOpen] = useState(false);
  const about = useAbout(unit);
  const chat = useWorkChat();
  const rows = [
    ...(about?.earlier ?? []).map((thread) => ({ id: String(thread.threadId), at: thread.lastMessageAt, name: thread.title, about: "", stopped: false, kept: thread.kept })),
    ...(about?.helpers ?? []).flatMap((helper) =>
      helper.state === "working" ? [] : [{ id: String(helper.threadId), at: helper.reportedAt ?? helper.askedAt, name: helper.name, about: helper.about ?? "", stopped: helper.state === "stopped", kept: false }],
    ),
  ].sort((a, b) => b.at - a.at);
  if (!rows.length) return null;
  return (
    <div className="work-chat">
      <button type="button" className="thread-earlier-fold" aria-expanded={open} onClick={() => setOpen((now) => !now)}>
        <Icon name="chevronRight" size={12} />
        {!about?.earlier.length ? "What its helpers did" : rows.length === 1 ? "1 conversation from before" : `${rows.length} conversations from before`}
      </button>
      {open ? (
        <ul className="work-chat-rows">
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" className="work-chat-open" title={row.about || row.name} onClick={() => chat.show(row.id)}>
                <span>{row.about ? <><b>{row.name}</b> {row.about}</> : row.name}</span>
                <time>{row.stopped ? "Stopped" : formatRelativeTime(row.at)}</time>
              </button>
              {row.kept ? (
                <button type="button" className="work-page-forget" onClick={() => void chat.bringBack(row.id)}>
                  Go on in this one
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

async function stopHelper(runId: string, executionId: string) {
  const answer = await requestSpectra("/api/spectra/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "stop", runId, executionId }),
  }).catch(() => null);
  // It had just finished: there is nothing left to stop.
  if (!answer?.ok && answer?.status !== 409) toast.error("That helper could not be stopped. Try again.");
}
