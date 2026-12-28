"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { WorkingMark } from "@/components/ui/skeleton";
import type { SpectraThread } from "../data/api";
import { api } from "../../../../convex/_generated/api";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import { workingLine } from "../island/working-line";
import { SpectraRichContent } from "../components/spectra-rich-content";
import { continueWork } from "./open-work";
import { goesOn, useRemovedWorks } from "./removed-works";
import { useWorkChat } from "./use-work-chat";
import { useWorkUnit, useWorkUnitActions } from "./use-work-units";

/*
 * What a work's chat shows of its helpers: a line while one is at it, and a
 * folded line when it is back. Nobody has to look at them; anyone can.
 */

type Helped = { threadId: string; name: string; failed?: boolean };

export function helperOf(metadata: unknown): Helped | null {
  const helper = (metadata as { helper?: Partial<Helped> } | null | undefined)?.helper;
  return helper && typeof helper.threadId === "string" && typeof helper.name === "string" ? { threadId: helper.threadId, name: helper.name, failed: helper.failed === true } : null;
}

/** Who is working for this chat right now, at its foot whatever goes on above, each with what it is on this moment. */
export function HelpersAtWork({ threadId }: { threadId: string }) {
  const helpers = useQuery(api.workChats.helping, useAuthedArgs({ threadId }));
  const chat = useWorkChat();
  if (!helpers?.length) return null;
  return (
    <ul className="chat-helping" role="status">
      {helpers.map((helper) => (
        <li key={helper.threadId}>
          <WorkingMark />
          <button type="button" title={helper.about} onClick={() => chat.show(String(helper.threadId))}>
            <b>{helper.name}</b>
            <span key={helper.doing} className="island-content-in">
              {helper.doing ? workingLine(helper.doing) : (helper.about ?? "Starting")}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The job a helper was given, at the top of what it did. Spectra wrote it, so it never stands as the person's words. */
export function HelperJob({ job, content }: { job: { about?: string }; content: string }) {
  const [open, setOpen] = useState(false);
  return (
    <article className="chat-report">
      <button type="button" className="thread-earlier-fold" aria-expanded={open} onClick={() => setOpen((now) => !now)}>
        <Icon name="chevronRight" size={12} />
        <span>
          Spectra asked for this{job.about ? <>: {job.about}</> : null}
        </span>
      </button>
      {open ? (
        <div className="chat-report-body">
          <SpectraRichContent content={content} />
        </div>
      ) : null}
    </article>
  );
}

export function helperJobOf(metadata: unknown): { about?: string } | null {
  const job = (metadata as { helperJob?: { about?: unknown } } | null | undefined)?.helperJob;
  return job ? (typeof job.about === "string" ? { about: job.about } : {}) : null;
}

/** What a helper came back with, folded under its name. */
export function HelperReport({ helper, content }: { helper: Helped; content: string }) {
  const [open, setOpen] = useState(false);
  const chat = useWorkChat();
  return (
    <article className="chat-report">
      <button type="button" className="thread-earlier-fold" aria-expanded={open} onClick={() => setOpen((now) => !now)}>
        <Icon name="chevronRight" size={12} />
        {helper.failed ? `${helper.name} stopped before it was done` : `${helper.name} is back`}
      </button>
      {open ? (
        <div className="chat-report-body">
          <SpectraRichContent content={content} />
          <button type="button" className="today-link" style={{ marginLeft: 0 }} onClick={() => chat.show(helper.threadId)}>
            See how it did it
          </button>
        </div>
      ) : null}
    </article>
  );
}

/** A work's chat before anything was said in it. */
export function FreshWorkChat({ thread, named }: { thread: Pick<SpectraThread, "workUnitId" | "workRole">; /** Its page says its name already. */ named: boolean }) {
  const work = useWorkUnit(thread.workRole === "main" ? thread.workUnitId : null);
  if (!work) return null;
  return (
    <div className="chat-fresh">
      {named ? null : <h2>{work.title}</h2>}
      <p>Everything about this work is said here, from start to finish. Spectra knows what is in it and where it stands, so just say what you want next.</p>
    </div>
  );
}

/** Over an earlier chat of a work, or a helper's own: whose it is, and the way back to the work's chat. */
export function ThreadPlace({ thread }: { thread: Pick<SpectraThread, "_id" | "workUnitId" | "workRole" | "helper"> }) {
  const aside = thread.workRole === "earlier" || thread.workRole === "helper";
  const work = useWorkUnit(thread.workUnitId);
  const chat = useWorkChat();
  const { bringBack } = useWorkUnitActions();
  const removed = useRemovedWorks(Boolean(thread.workUnitId) && work === null)?.find((each) => String(each.workUnitId) === thread.workUnitId);
  if (removed)
    return (
      <p className="chat-aside">
        <Icon name="work" size={15} />
        <span>
          {removed.title} was removed. {thread.workRole === "main" ? "You can restore it until" : "This goes with it on"} {goesOn(removed.goesAt)}.
        </span>
        <button type="button" onClick={() => void bringBack({ id: String(removed.workUnitId), title: removed.title })}>
          Restore
        </button>
      </p>
    );
  if (!aside || !work) return null;
  const id = String(work.workUnitId);
  // Its chat goes by the work's name, so that is the way back to it.
  if (thread.workRole === "helper")
    return (
      <p className="chat-aside">
        <Icon name="work" size={15} />
        <button type="button" onClick={() => void chat.open(id)}>
          Created from {work.title}
        </button>
      </p>
    );
  return (
    <p className="chat-aside">
      <Icon name="work" size={15} />
      <span>
        {"An earlier chat about "}
        <button type="button" onClick={() => continueWork(id, "chat")}>
          {work.title}
        </button>
        .
      </span>
      <button type="button" onClick={() => void chat.bringBack(thread._id)}>
        Go on in this one
      </button>
    </p>
  );
}
