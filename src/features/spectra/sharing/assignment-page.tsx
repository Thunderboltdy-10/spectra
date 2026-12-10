"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ArrowLeft, Award, Bell, Check, CheckCircle2, CircleDashed, CircleDot, ClipboardCheck, Download, Loader2, Pencil, Trash2, Undo2 } from "@/components/icons/glyph-icons";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IconButton } from "@/components/ui/icon-button";
import { NumberField } from "@/components/ui/number-field";
import { PageHeader } from "@/components/ui/page-header";
import { ReadingSkeleton } from "@/components/ui/page-skeletons";
import { EmptyState } from "@/components/ui/page-state";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import type { BarCommand } from "@/components/ui/adaptive-bar";
import { useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useQuery } from "../data/use-kept-query";
import { useAuthedArgs } from "../data/use-authed-args";
import { ArtifactContent } from "../pages/public-share-shell";
import { downloadDocumentBlob } from "../components/artifact-studio-file-utils";
import { workspaceInk } from "../organization/node-identity";
import { fullTime } from "../mail/when-words";
import { AssignDialog } from "./assign-dialog";
import { MEMBER_STATE_WORDS, dueLine, errorWords, initials, personHue, rosterCsv, scoreWords, type MemberState } from "./sharing-words";

/*
 * One assignment (11-sharing.md). A leader sees each member as Handed in
 * (with the time, and Late) or Not handed in yet, and nothing more: whether
 * someone has started is theirs. Opening a hand-in shows it as it was handed
 * in, with Return, a score and a few words. A member sees their own way
 * through it: Not started, Started, Handed in, Returned.
 */

type Page = NonNullable<FunctionReturnType<typeof api.assignments.page>>;
type LeaderPage = Extract<Page, { leader: true }>;
type MemberPage = Extract<Page, { leader: false }>;

export const assignmentHref = (assignmentId: string, handInId?: string) => `/assignments/${assignmentId}${handInId ? `?handIn=${handInId}` : ""}`;

export function AssignmentPage({ assignmentId, handInId }: { assignmentId: string; handInId?: string }) {
  const page = useQuery(api.assignments.page, useAuthedArgs({ assignmentId: assignmentId as Id<"assignments"> }));
  if (page === undefined) return <ReadingSkeleton label="Opening the assignment" />;
  if (page === null)
    return (
      <div className="assignment-page">
        <EmptyState icon={ClipboardCheck} title="This assignment is no longer here" detail="It may have been deleted, or you are no longer in its class." />
      </div>
    );
  return page.leader ? <LeaderView page={page} handInId={handInId} /> : <MemberView page={page} />;
}

function Brief({ page, children }: { page: Page; children?: React.ReactNode }) {
  return (
    <section className="assignment-brief" aria-label="Instructions" style={{ "--place-ink": workspaceInk(page.place.color) } as CSSProperties}>
      <div className="assignment-brief-meta">
        <span className="assignment-place">{page.place.title}</span>
        {page.dueAt !== undefined ? <span className="assignment-due" data-past={page.dueAt < Date.now() || undefined}>{dueLine(page.dueAt)}</span> : <span className="assignment-due">No due date</span>}
      </div>
      {page.instructions ? <p className="assignment-instructions">{page.instructions}</p> : null}
      {children}
    </section>
  );
}

/** How many have handed in, as a ring that fills. */
function HandedInRing({ handedIn, members }: { handedIn: number; members: number }) {
  const share = members ? Math.min(1, handedIn / members) : 0;
  const r = 30;
  const length = 2 * Math.PI * r;
  return (
    <div className="handed-ring" role="img" aria-label={`${handedIn} of ${members} handed in`}>
      <svg viewBox="0 0 72 72" aria-hidden>
        <circle cx="36" cy="36" r={r} className="handed-ring-track" />
        <circle cx="36" cy="36" r={r} className="handed-ring-fill" strokeDasharray={length} strokeDashoffset={length * (1 - share)} style={{ "--ring-length": length } as CSSProperties} />
      </svg>
      <span className="handed-ring-count">
        <strong>{handedIn}</strong>
        <span>of {members}</span>
      </span>
    </div>
  );
}

function LeaderView({ page, handInId }: { page: LeaderPage; handInId?: string }) {
  const router = useRouter();
  const remind = useMutation(api.assignments.remind);
  const remove = useMutation(api.assignments.remove);
  const markSeen = useMutation(api.assignments.markSeen);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const seen = useRef(-1);
  // Opening the page is what settles the bell's "people handed in".
  useEffect(() => {
    if (seen.current === page.fresh || !page.fresh) return;
    seen.current = page.fresh;
    void markSeen({ assignmentId: page.assignmentId }).catch(() => undefined);
  }, [markSeen, page.assignmentId, page.fresh]);

  const waiting = page.members - page.handedIn;
  const commands: BarCommand[] = [
    {
      id: "remind",
      icon: <Bell className="size-4" />,
      label: "Remind",
      disabled: !waiting || busy,
      onSelect: () =>
        void remind({ assignmentId: page.assignmentId })
          .then((result) =>
            result.reminded
              ? toast.success(waiting === 1 ? "Reminded the 1 person not handed in yet." : `Reminded the ${waiting} people not handed in yet.`)
              : toast.info("They were reminded less than an hour ago."),
          )
          .catch((error) => toast.error(errorWords(error))),
    },
    {
      id: "export",
      icon: <Download className="size-4" />,
      label: "Export scores",
      onSelect: () => downloadDocumentBlob(`${page.title}.csv`, new Blob([rosterCsv(page.roster)], { type: "text/csv" })),
    },
    { id: "edit", icon: <Pencil className="size-4" />, label: "Edit", onSelect: () => setEditing(true) },
    { id: "delete", icon: <Trash2 className="size-4" />, label: "Delete", onSelect: () => setDeleting(true) },
  ];
  const open = page.roster.find((row) => row.handInId === handInId);

  return (
    <div className="assignment-page" data-spectra-app-surface="true">
      <PageHeader
        level="nested"
        title={page.title}
        lead={<IconButton label="Back" icon={<ArrowLeft className="size-4" />} onClick={() => router.back()} />}
        commands={commands}
        barLabel="Assignment commands"
      />
      <div className="assignment-layout" data-open={open ? "" : undefined}>
        <div className="assignment-main">
          <Brief page={page}>
            <HandedInRing handedIn={page.handedIn} members={page.members} />
          </Brief>
          <section aria-labelledby="hand-ins-title" className="assignment-roster">
            <h2 id="hand-ins-title" className="assignment-section-title">
              Hand-ins
              {page.toReturn ? <span className="assignment-section-count">{page.toReturn} to return</span> : null}
            </h2>
            {page.members === 0 ? (
              <p className="assignment-quiet">Nobody is in {page.place.title} yet. Share the class with people and they see this here.</p>
            ) : (
              <ul>
                {page.roster.map((row, index) => (
                  <li key={row.person.accountId} style={{ "--row-index": index } as CSSProperties}>
                    <RosterRow row={row} active={row.handInId === handInId} onOpen={() => row.handInId && router.push(assignmentHref(page.assignmentId, row.handInId))} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        {open?.handInId ? (
          <HandInPane key={open.handInId} handInId={open.handInId} onClose={() => router.push(assignmentHref(page.assignmentId))} />
        ) : null}
      </div>
      {editing ? <AssignDialog open edit={page} onClose={() => setEditing(false)} /> : null}
      <ConfirmDialog
        open={deleting}
        title="Delete this assignment?"
        detail="It leaves Tasks and the class. Everyone keeps their own copy, and what they handed in stays with them."
        confirmLabel="Delete"
        destructive
        pending={busy}
        onCancel={() => setDeleting(false)}
        onConfirm={() => {
          setBusy(true);
          void remove({ assignmentId: page.assignmentId })
            .then(() => {
              toast.success("Deleted the assignment.");
              router.back();
            })
            .catch((error) => toast.error(errorWords(error)))
            .finally(() => {
              setBusy(false);
              setDeleting(false);
            });
        }}
      />
    </div>
  );
}

function RosterRow({ row, active, onOpen }: { row: LeaderPage["roster"][number]; active: boolean; onOpen: () => void }) {
  const handed = row.state !== "not_handed_in";
  const body = (
    <>
      <span className="roster-face" style={{ "--face-hue": personHue(row.person.accountId) } as CSSProperties} aria-hidden>
        {initials(row.person.name)}
      </span>
      <span className="roster-name">{row.person.name}</span>
      <span className="roster-state" data-state={row.state}>
        {row.state === "returned" ? (
          <>
            <Award className="size-3.5" aria-hidden /> Returned{row.score !== undefined ? `, ${scoreWords(row.score, row.maxScore)}` : ""}
          </>
        ) : handed ? (
          <>
            <CheckCircle2 className="size-3.5" aria-hidden /> Handed in {row.handedInAt ? fullTime(row.handedInAt) : ""}
          </>
        ) : (
          "Not handed in yet"
        )}
      </span>
      {row.late ? <span className="roster-late">Late</span> : null}
    </>
  );
  return handed ? (
    <button type="button" className="roster-row" data-active={active || undefined} onClick={onOpen}>
      {body}
    </button>
  ) : (
    <div className="roster-row" data-waiting="">
      {body}
    </div>
  );
}

/** One hand-in as it was handed in, and Return with a score and a few words. */
function HandInPane({ handInId, onClose }: { handInId: string; onClose: () => void }) {
  const view = useQuery(api.assignments.handInView, useAuthedArgs({ handInId: handInId as Id<"handIns"> }));
  const giveBack = useMutation(api.assignments.giveBack);
  const [score, setScore] = useState("");
  const [maxScore, setMaxScore] = useState("");
  const [feedback, setFeedback] = useState("");
  const [sending, setSending] = useState(false);
  const filled = useRef(false);
  useEffect(() => {
    if (!view || filled.current) return;
    filled.current = true;
    setScore(view.score === undefined ? "" : String(view.score));
    setMaxScore(view.maxScore === undefined ? "" : String(view.maxScore));
    setFeedback(view.feedback ?? "");
  }, [view]);
  if (view === undefined)
    return (
      <aside className="handin-pane" aria-busy="true">
        <ReadingSkeleton label="Opening the hand-in" />
      </aside>
    );
  if (view === null) return null;
  const returnIt = async () => {
    setSending(true);
    try {
      const parsed = score.trim() ? Number(score) : undefined;
      const out = maxScore.trim() ? Number(maxScore) : undefined;
      await giveBack({
        handInId: view.handInId,
        // An emptied field takes the earlier score away rather than keeping it.
        score: parsed !== undefined && Number.isFinite(parsed) ? parsed : null,
        maxScore: out !== undefined && Number.isFinite(out) ? out : null,
        feedback,
      });
      toast.success(`Returned to ${view.person.name.split(" ")[0]}.`);
    } catch (error) {
      toast.error(errorWords(error));
    } finally {
      setSending(false);
    }
  };
  return (
    <aside className="handin-pane" aria-label={`${view.person.name}'s hand-in`}>
      <header className="handin-pane-head">
        <span className="roster-face" style={{ "--face-hue": personHue(view.person.accountId) } as CSSProperties} aria-hidden>
          {initials(view.person.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="handin-pane-name">{view.person.name}</p>
          <p className="handin-pane-when">
            Handed in {view.handedInAt ? fullTime(view.handedInAt) : ""}
            {view.late ? <span className="roster-late">Late</span> : null}
          </p>
        </div>
        <IconButton label="Close" icon="close" onClick={onClose} />
      </header>
      <div className="handin-pane-body">
        {view.content ? (
          <ArtifactContent artifact={{ artifactId: view.handInId, title: view.title, blueprintKey: view.blueprintKey, content: view.content, updatedAt: view.handedInAt ?? Date.now() }} />
        ) : view.blueprintKey === "quiz" ? (
          <div className="handin-quiz-score">
            <strong>{scoreWords(view.score, view.maxScore) || "No score"}</strong>
            <span>on the quiz</span>
          </div>
        ) : null}
        {view.aiChanges?.length ? (
          <details className="handin-ai">
            <summary>What Spectra wrote or changed ({view.aiChanges.length})</summary>
            <ul>
              {view.aiChanges.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
      <footer className="handin-return">
        <div className="handin-score">
          <NumberField aria-label="Score" value={score} onChange={(event) => setScore(event.target.value)} placeholder="Score" min={0} />
          <span aria-hidden>/</span>
          <NumberField aria-label="Out of" value={maxScore} onChange={(event) => setMaxScore(event.target.value)} placeholder="Out of" min={0} />
        </div>
        <Textarea aria-label="Feedback" value={feedback} onChange={(event) => setFeedback(event.target.value)} placeholder="A few words for them, if it helps" rows={3} maxLength={4000} />
        <Button variant="primary" size="md" disabled={sending} onClick={() => void returnIt()}>
          {sending ? <Loader2 className="size-3.5 animate-spin" /> : view.state === "returned" ? <Check className="size-3.5" /> : <Undo2 className="size-3.5" />}
          {view.state === "returned" ? "Return again" : "Return"}
        </Button>
      </footer>
    </aside>
  );
}

const STEPS: MemberState[] = ["not_started", "started", "handed_in", "returned"];
const STEP_ICON = { not_started: CircleDashed, started: CircleDot, handed_in: CheckCircle2, returned: Award } as const;

/** Where the member is: four steps, the ones behind them lit. */
export function MemberSteps({ state }: { state: MemberState }) {
  const at = STEPS.indexOf(state);
  return (
    <ol className="member-steps" aria-label={`Where you are: ${MEMBER_STATE_WORDS[state]}`}>
      {STEPS.map((step, index) => {
        const Glyph = STEP_ICON[step];
        return (
          <li key={step} data-done={index < at || undefined} data-current={index === at || undefined}>
            <Glyph className="size-4" aria-hidden />
            <span>{MEMBER_STATE_WORDS[step]}</span>
          </li>
        );
      })}
    </ol>
  );
}

function MemberView({ page }: { page: MemberPage }) {
  const router = useRouter();
  const open = useMutation(api.assignments.open);
  const [opening, setOpening] = useState(false);
  const go = async () => {
    setOpening(true);
    try {
      const result = await open({ assignmentId: page.assignmentId });
      router.push(`/library/${result.artifactId}`);
    } catch (error) {
      toast.error(errorWords(error));
      setOpening(false);
    }
  };
  return (
    <div className="assignment-page" data-spectra-app-surface="true">
      <PageHeader level="nested" title={page.title} lead={<IconButton label="Back" icon={<ArrowLeft className="size-4" />} onClick={() => router.back()} />} />
      <div className="assignment-layout">
        <div className="assignment-main">
          <Brief page={page}>
            <p className="assignment-from">From {page.from.name}</p>
          </Brief>
          <MemberSteps state={page.state} />
          {page.state === "returned" ? (
            <section className="assignment-returned" aria-label="Returned to you">
              {page.score !== undefined ? <strong className="assignment-score">{scoreWords(page.score, page.maxScore)}</strong> : null}
              {page.feedback ? <blockquote>{page.feedback}</blockquote> : <p className="assignment-quiet">Returned without a note.</p>}
            </section>
          ) : null}
          <div className="assignment-go">
            <Button variant="primary" size="md" disabled={opening} onClick={() => void go()}>
              {opening ? <Loader2 className="size-3.5 animate-spin" /> : <Pencil className="size-3.5" />}
              {page.state === "not_started" ? (page.blueprintKey === "quiz" ? "Take the quiz" : "Start") : "Open your copy"}
            </Button>
            {page.state === "not_started" && page.blueprintKey !== "quiz" ? (
              <p className="assignment-quiet">You get your own copy in your Library. Only you see it until you hand it in.</p>
            ) : page.late && page.state !== "returned" ? (
              <p className="assignment-quiet">It is past the due time. You can still hand it in; it shows as late.</p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
