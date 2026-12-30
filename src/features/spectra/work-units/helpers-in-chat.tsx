"use client";

import { useConvex, type ConvexReactClient } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { WorkingMark } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { plainEmphasis } from "../ai/inline-emphasis";
import { withGoAhead } from "../code/say";
import type { SpectraThread } from "../data/api";
import { api } from "../../../../convex/_generated/api";
import { isPracticeId, usePracticeHelping } from "../data/practice";
import { requestSpectra } from "../data/request";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import { workingLine } from "../island/working-line";
import { SpectraRichContent } from "../components/spectra-rich-content";
import { continueWork } from "./open-work";
import { goesOn, useRemovedWorks } from "./removed-works";
import { useWorkChat } from "./use-work-chat";
import { useWorkUnit, useWorkUnitActions } from "./use-work-units";

/*
 * What a chat shows of its helpers: a line while one is at it, waits for a
 * place or for an answer, and a folded line when it is back. Nobody has to
 * look at them; anyone can. What only the person may allow is pressed here.
 */

type Helped = { threadId: string; name: string; failed?: boolean };

export function helperOf(metadata: unknown): Helped | null {
  const helper = (metadata as { helper?: Partial<Helped> } | null | undefined)?.helper;
  return helper && typeof helper.threadId === "string" && typeof helper.name === "string" ? { threadId: helper.threadId, name: helper.name, failed: helper.failed === true } : null;
}

type Asked = { toolCallId: string; kind: "approval" | "question"; options: Array<{ key: string; label: string }> };

/** Sends what the person chose. Their choices are the question's own; an approval has only its two. */
async function answerHelper(convex: ConvexReactClient, runId: string, executionId: string, asked: Asked, choice: { key: string }) {
  const answer: FunctionArgs<typeof api.spectraHarness.answer>["answer"] = asked.kind === "approval" ? { kind: "approval", allowed: choice.key === "allow" } : { kind: "question", choiceKey: choice.key };
  const said = await withGoAhead(convex, { action: "answer", runId, executionId, toolCallId: asked.toolCallId, answer, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }).catch((error: unknown) => void toast.error(error instanceof Error ? error.message : "That answer wasn’t sent. Try again."));
  if (!said) return;
  const sent = await requestSpectra("/api/spectra/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(said),
  }).catch(() => null);
  if (sent?.ok) return void sent.body?.cancel().catch(() => undefined);
  // A refusal comes with its reason, such as an answer given in another window.
  const reason = sent?.status === 409 || sent?.status === 403 ? await sent.text().catch(() => "") : "";
  toast.error(reason || "That answer wasn’t sent. Try again.");
}

/** A helper that stopped at something only the person may allow. */
function HelperAsksLeave({ name, question, asked, onShow, onAnswer }: { name: string; question: string; asked: Asked; onShow: () => void; onAnswer: (choice: { key: string; label: string }) => Promise<void> }) {
  const [sent, setSent] = useState(false);
  const choices = asked.options.length ? asked.options : [{ key: "allow", label: "Allow" }, { key: "deny", label: "Don’t allow" }];
  return (
    <li data-asks>
      <Icon name="help" size={16} />
      <button type="button" onClick={onShow}>
        <b>{name} asks you first</b>
        <span>{plainEmphasis(question)}</span>
      </button>
      <div className="chat-helping-answers">
        {choices.map((choice) => (
          <Button
            key={choice.key}
            size="sm"
            variant={choice.key === "allow" ? "primary" : "secondary"}
            disabled={sent}
            onClick={() => {
              setSent(true);
              void onAnswer(choice).finally(() => setSent(false));
            }}
          >
            {choice.label}
          </Button>
        ))}
      </div>
    </li>
  );
}

/** What stands under a helper's name. */
function helperLine(helper: { state?: string; about?: string; doing?: string; asks?: { question: string } }) {
  if (helper.state === "waiting") return "Waits for a place, then starts by itself";
  if (helper.state === "asking") return `Asks: ${plainEmphasis(helper.asks?.question ?? "").replace(/\s+/g, " ")}`;
  return helper.doing ? workingLine(helper.doing) : (helper.about ?? "Starting");
}

/** Who helps this chat right now, at its foot whatever goes on above, each with what it is on this moment. */
export function HelpersAtWork({ threadId }: { threadId: string }) {
  const practice = isPracticeId(threadId);
  const theirs = useQuery(api.helpers.helping, useAuthedArgs(practice ? "skip" : { threadId }));
  const practised = usePracticeHelping(threadId);
  const helpers: ReadonlyArray<Partial<Omit<NonNullable<typeof theirs>[number], "threadId" | "name">> & { threadId: string; name: string }> | undefined = practice ? practised : theirs;
  const chat = useWorkChat();
  const convex = useConvex();
  if (!helpers?.length) return null;
  return (
    <ul className="chat-helping" role="status">
      {helpers.map((helper) => {
        const { permission, runId, executionId } = helper;
        const show = () => chat.show(String(helper.threadId));
        if (permission && runId && executionId)
          return <HelperAsksLeave key={helper.threadId} name={helper.name} question={helper.asks?.question ?? ""} asked={permission} onShow={show} onAnswer={(choice) => answerHelper(convex, String(runId), executionId, permission, choice)} />;
        const line = helperLine(helper);
        return (
          <li key={helper.threadId}>
            {helper.state === "waiting" ? <Icon name="clock" size={16} /> : helper.state === "asking" ? <Icon name="help" size={16} /> : <WorkingMark />}
            <button type="button" title={helper.state === "asking" ? line : helper.about} disabled={practice} onClick={show}>
              <b>{helper.name}</b>
              <span key={line} className="island-content-in">
                {line}
              </span>
            </button>
          </li>
        );
      })}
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
          {/* Practice in Setup has no thread of its own to show. */}
          {isPracticeId(helper.threadId) ? null : (
            <button type="button" className="today-link" style={{ marginLeft: 0 }} onClick={() => chat.show(helper.threadId)}>
              See how it did it
            </button>
          )}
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
      <p>{work.code ? "Everything about this project is said here. Say what you want to make or change, and Spectra does it in its files." : "Everything about this work is said here, from start to finish. Spectra knows what is in it and where it stands, so just say what you want next."}</p>
    </div>
  );
}

/** Over an earlier chat of a work, or a helper's own: whose it is, and the way back to the chat it belongs to. */
export function ThreadPlace({ thread }: { thread: Pick<SpectraThread, "_id" | "workUnitId" | "workRole" | "helper" | "helperOf"> }) {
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
  if (thread.helperOf) {
    const { helperOf } = thread;
    return (
      <p className="chat-aside">
        <Icon name="conversations" size={15} />
        <button type="button" onClick={() => chat.show(helperOf)}>
          Back to the thread it helps
        </button>
      </p>
    );
  }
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
