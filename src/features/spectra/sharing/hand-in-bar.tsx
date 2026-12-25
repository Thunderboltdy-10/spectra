"use client";

import { useState, type CSSProperties } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Award, Check, ClipboardCheck, Loader2, Undo2 } from "@/components/icons/glyph-icons";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { commandTarget } from "@/components/ui/spectra-targets";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useSideQuery } from "../data/use-kept-query";
import { useAuthedArgs } from "../data/use-authed-args";
import { assignmentHref } from "./assignment-href";
import { dueLine, errorWords, scoreWords } from "./sharing-words";

/*
 * Where an assignment stands, in the header of the work itself (11-sharing.md,
 * "Handing in"). A member's copy shows when it is due and Hand in; once handed
 * in, a stamp and Take back; once returned, the score and a note to read. The
 * leader's template shows how many have handed in and opens the assignment.
 */

export function HandInBar({ artifactId }: { artifactId: string }) {
  const status = useSideQuery(api.assignments.forArtifact, useAuthedArgs({ artifactId: artifactId as Id<"spectraArtifacts"> }));
  const router = useRouter();
  if (!status) return null;
  if (status.as === "leader")
    return (
      <button
        type="button"
        className="handin-bar is-leader"
        data-fresh={status.fresh > 0 || undefined}
        onClick={() => router.push(assignmentHref(status.assignmentId))}
        title={`Open ${status.title}`}
      >
        <MiniRing share={status.members ? status.handedIn / status.members : 0} />
        <span>
          {status.handedIn} of {status.members} handed in
        </span>
      </button>
    );
  return <MemberBar status={status} />;
}

type MemberStatus = Extract<NonNullable<FunctionReturnType<typeof api.assignments.forArtifact>>, { as: "member" }>;

function MemberBar({ status }: { status: MemberStatus }) {
  const handIn = useMutation(api.assignments.handIn);
  const takeBack = useMutation(api.assignments.takeBack);
  const markReturnSeen = useMutation(api.assignments.markReturnSeen);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [withAi, setWithAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stamped, setStamped] = useState(false);
  const quiz = status.blueprintKey === "quiz";

  const run = async (work: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    try {
      await work();
      after?.();
    } catch (error) {
      toast.error(errorWords(error));
    } finally {
      setBusy(false);
    }
  };

  if (status.state === "returned")
    return (
      <Popover
        onOpenChange={(next) => {
          if (next) void markReturnSeen({ assignmentId: status.assignmentId }).catch(() => undefined);
        }}
      >
        <PopoverTrigger asChild>
          <button type="button" className="handin-bar is-returned">
            <Award className="size-3.5" aria-hidden />
            <span>Returned{status.score !== undefined ? `, ${scoreWords(status.score, status.maxScore)}` : ""}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent sheet align="end" className="handin-pop">
          <p className="handin-pop-title">{status.title}</p>
          {status.score !== undefined ? <p className="handin-pop-score">{scoreWords(status.score, status.maxScore)}</p> : null}
          {status.feedback ? <blockquote className="handin-pop-feedback">{status.feedback}</blockquote> : <p className="share-quiet">No note with it.</p>}
          <p className="share-quiet">From {status.from.name}</p>
        </PopoverContent>
      </Popover>
    );

  if (status.state === "handed_in")
    return (
      <div className="handin-bar is-handed" data-stamped={stamped || undefined}>
        <span className="handin-stamp" aria-hidden>
          <Check className="size-3.5" />
        </span>
        <span>Handed in{status.late ? ", late" : ""}</span>
        <button
          type="button"
          className="handin-bar-undo"
          disabled={busy}
          onClick={() => void run(() => takeBack({ assignmentId: status.assignmentId }), () => toast.info("Taken back. Hand it in again when it is ready."))}
        >
          <Undo2 className="size-3" aria-hidden /> Take back
        </button>
      </div>
    );

  const due = dueLine(status.dueAt);
  return (
    <div className="handin-bar is-open" data-late={status.late || undefined}>
      <button type="button" className="handin-bar-title" onClick={() => router.push(assignmentHref(status.assignmentId))} title="Open the assignment">
        <ClipboardCheck className="size-3.5" aria-hidden />
        <span>{due || status.title}</span>
      </button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="primary" size="sm" className="handin-bar-go" {...commandTarget("sharing.hand_in")}>
            Hand in
          </Button>
        </PopoverTrigger>
        <PopoverContent sheet align="end" className="handin-pop">
          <p className="handin-pop-title">Hand in {status.title}?</p>
          <p className="share-quiet">
            {quiz
              ? `${status.from.name} gets your latest finished attempt.`
              : `${status.from.name} gets it as it is now. You can take it back until it is returned.`}
          </p>
          {quiz ? null : (
            <label className="share-switch-row">
              <span>
                Include AI changes
                <span className="share-quiet">Shows which parts the AI wrote or changed.</span>
              </span>
              <Switch checked={withAi} onCheckedChange={setWithAi} aria-label="Include AI changes" />
            </label>
          )}
          <div className="handin-pop-foot">
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Not yet
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={() =>
                void run(
                  () => handIn({ assignmentId: status.assignmentId, ...(quiz ? {} : { includeAiChanges: withAi }) }),
                  () => {
                    setOpen(false);
                    setStamped(true);
                    window.setTimeout(() => setStamped(false), 1400);
                  },
                )
              }
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <ClipboardCheck className="size-3.5" />}
              Hand in
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function MiniRing({ share }: { share: number }) {
  const r = 7;
  const length = 2 * Math.PI * r;
  return (
    <svg className="handin-mini-ring" viewBox="0 0 18 18" aria-hidden>
      <circle cx="9" cy="9" r={r} className="handed-ring-track" />
      <circle cx="9" cy="9" r={r} className="handed-ring-fill" strokeDasharray={length} strokeDashoffset={length * (1 - Math.min(1, share))} style={{ "--ring-length": length } as CSSProperties} />
    </svg>
  );
}
