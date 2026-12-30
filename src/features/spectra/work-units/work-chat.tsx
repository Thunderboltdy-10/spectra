"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { WorkingMark } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import { plainEmphasis } from "../ai/inline-emphasis";
import { formatRelativeTime } from "../components/spectra-view-model";
import { requestSpectra } from "../data/request";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import { useSideThread } from "../island/side-thread";
import { useWorkChat } from "./use-work-chat";
import type { WorkUnitRead } from "./work-unit-model";

/*
 * What a work's page says of its conversations (docs/product/WORK.md, "One
 * chat"), under its suggestions. The chat itself is beside the page and in the
 * island, so the page holds no copy of it: only the way back to it while it is
 * closed, whoever is helping right now, and what helpers did and was said before.
 */

const useAbout = (unit: WorkUnitRead) => useQuery(api.workChats.about, useAuthedArgs({ workUnitId: String(unit.workUnitId) }));

/** Under the suggestions: the chat, who helps in it, and what came before. Nothing while there is nothing to say. */
export function WorkChat({ unit }: { unit: WorkUnitRead }) {
  return (
    <div className="work-page-chat" data-place-part="chat" data-shared-with="nobody">
      <GoOnInChat unit={unit} />
      <HelpingNow unit={unit} />
      <SaidBefore unit={unit} />
    </div>
  );
}

/** Goes on with the chat, beside the page. Not there while it is open already. */
function GoOnInChat({ unit }: { unit: WorkUnitRead }) {
  const chat = useWorkChat();
  const beside = useSideThread().thread?.threadId;
  const main = useAbout(unit)?.main;
  if (beside && beside === String(unit.mainThreadId)) return null;
  const going = Boolean(main?.messageCount);
  return (
    <button type="button" className="work-chat-go" onClick={() => void chat.open(String(unit.workUnitId))}>
      <Icon name="conversations" size={20} aria-hidden />
      <span>
        <b>{going ? "Continue the chat" : "Start the chat"}</b>
        <small>{going && main?.previewText ? plainEmphasis(main.previewText) : "Spectra knows what is in it and where it stands."}</small>
      </span>
      {going && main?.lastMessageAt ? <time>{formatRelativeTime(main.lastMessageAt)}</time> : null}
      <Icon name="arrowRight" size={16} aria-hidden />
    </button>
  );
}

/** Who is helping in it right now, who waits for a place or an answer, and with what. Nothing at any other time. */
function HelpingNow({ unit }: { unit: WorkUnitRead }) {
  const about = useAbout(unit);
  const chat = useWorkChat();
  const working = about?.helpers.filter((helper) => helper.state !== "done" && helper.state !== "stopped") ?? [];
  if (!working.length) return null;
  return (
    <div className="work-chat" role="status">
      {working.map((helper) => (
        <div key={helper.threadId} className="work-chat-helping">
          {helper.state === "waiting" ? <Icon name="clock" size={15} /> : helper.state === "asking" ? <Icon name="help" size={15} /> : <WorkingMark />}
          <button type="button" className="work-chat-open" onClick={() => chat.show(String(helper.threadId))}>
            <b>{helper.name}</b> {helper.state === "waiting" ? "waits for a place, then starts by itself" : helper.state === "asking" ? "waits for an answer in the chat" : (helper.about ?? "is working on a part of this")}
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

/** How many of those from before are read without asking for all of them. */
const SHOWN = 3;

/** What helpers did and was said before, newest first. A few are shown, and the rest fade out until asked for. */
function SaidBefore({ unit }: { unit: WorkUnitRead }) {
  const [open, setOpen] = useState(false);
  const about = useAbout(unit);
  const chat = useWorkChat();
  const helpers = (about?.helpers ?? []).filter((helper) => helper.state === "done" || helper.state === "stopped");
  const earlier = about?.earlier ?? [];
  const rows = [
    ...earlier.map((thread) => ({ id: String(thread.threadId), at: thread.lastMessageAt, name: thread.title, about: "", stopped: false, kept: thread.kept })),
    ...helpers.map((helper) => ({ id: String(helper.threadId), at: helper.reportedAt ?? helper.askedAt, name: helper.name, about: helper.about ?? "", stopped: helper.state === "stopped", kept: false })),
  ].sort((a, b) => b.at - a.at);
  if (!rows.length) return null;
  // One more than is shown is not worth hiding.
  const folds = rows.length > SHOWN + 1;
  const folded = folds && !open;
  return (
    <section className="work-before" aria-label="From before">
      <h3>{!earlier.length ? "What its helpers did" : !helpers.length ? "Earlier conversations" : "Helpers and earlier conversations"}</h3>
      <div className="work-before-list" data-folded={folded || undefined}>
        <ul>
          {(folded ? rows.slice(0, SHOWN + 2) : rows).map((row, index) => (
            // Those under the fade are only seen: Show all brings them in reach.
            <li key={row.id} inert={folded && index >= SHOWN}>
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
      </div>
      {folds ? (
        <button type="button" className="work-before-all" aria-expanded={open} onClick={() => setOpen((now) => !now)}>
          {open ? "Show fewer" : `Show all ${rows.length}`}
          <Icon name={open ? "chevronUp" : "chevronDown"} size={13} />
        </button>
      ) : null}
    </section>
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
