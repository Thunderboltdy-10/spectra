"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState, ProblemState } from "@/components/ui/page-state";
import type { SchoolSyncKind } from "../../../../shared/school-sync";
import { resolveSpectraManageBacIdentity } from "../data/api";
import { useSchoolOnboardingStatus } from "../data/shared-queries";
import { ClassTile, useDueByClass } from "./school-classes";
import { hasSchoolTaskSnapshot, sentenceOf, type SchoolPreferences, type SchoolSyncStatus } from "./school-model";
import { TicketsSkeleton, WeekStripSkeleton } from "./school-skeletons";
import { SyncSlip } from "./school-sync";
import { TasksSection, type TaskView } from "./school-tasks";
import { WeekStrip } from "./school-tickets";
import { useClassBook } from "./use-class-book";

/*
 * The Overview is the student's week: the days across the top, then every
 * task as tickets (current, past or all, by class, found by words), grouped
 * the way a student plans. Beside it, their subjects and what syncs from
 * ManageBac, each kind with its own choice and Sync now.
 */

export type OverviewChoice = { kind: "task" | "class"; id: string } | null;

export function Overview({
  now,
  status,
  preferences,
  chosen,
  onChoose,
  onOpenClasses,
  view,
  onViewChange,
  onSync,
  syncingKind,
  syncing,
  onNotice,
}: {
  now: number;
  status: SchoolSyncStatus | undefined;
  preferences: SchoolPreferences | undefined;
  chosen: OverviewChoice;
  onChoose: (choice: NonNullable<OverviewChoice>) => void;
  onOpenClasses: () => void;
  view: TaskView;
  onViewChange: (view: TaskView) => void;
  onSync: (kind?: SchoolSyncKind) => void;
  syncingKind: SchoolSyncKind | "all" | null;
  syncing: boolean;
  onNotice: (message: string) => void;
}) {
  const book = useClassBook();
  const { tasks, counts } = useDueByClass();
  const [matching, setMatching] = useState(false);
  // Nothing comes in until the student has said which classes are theirs this year.
  const classesToChoose = useSchoolOnboardingStatus()?.phase === "choose_classes";
  const subjects = book.classes.filter((cls) => !cls.archived && book.of(cls.providerClassId, cls.title)?.subject);

  if (status === undefined)
    return (
      <div className="school-columns">
        <div className="min-w-0">
          <WeekStripSkeleton />
          <TicketsSkeleton label="Loading School" />
        </div>
      </div>
    );
  const connection = status.connection;
  if (connection.state === "not_connected")
    return (
      <EmptyState
        icon="school"
        title="ManageBac isn't connected"
        detail={connection.problem ? `${connection.problem.message} ${connection.problem.fixHint}` : "Your school connects ManageBac once; then your tasks and classes come in here."}
      />
    );

  async function matchAccount() {
    setMatching(true);
    try {
      await resolveSpectraManageBacIdentity();
      onNotice("Matched. Your classes and tasks come in with the next sync.");
    } catch (error) {
      onNotice(sentenceOf(error, "Spectra couldn't match you yet. Try again later, or ask your school."));
    } finally {
      setMatching(false);
    }
  }

  return (
    <div className="school-columns">
      <div className="min-w-0">
        {connection.problem ? (
          <ProblemState
            compact
            className="mb-6 items-start text-left"
            title={connection.problem.message}
            detail={connection.problem.fixHint}
            action={
              connection.problem.fixBy === "student" ? (
                <Button size="sm" variant="primary" disabled={matching} onClick={() => matchAccount()}>
                  {matching ? "Matching" : "Match my account"}
                </Button>
              ) : undefined
            }
          />
        ) : null}
        <WeekStrip tasks={tasks ?? []} book={book} now={now} known={hasSchoolTaskSnapshot(status)} />
        <div className="mt-5">
          {classesToChoose ? (
            <EmptyState
              icon="school"
              title="Choose this year's classes"
              detail="Their tasks, deadlines and lessons then come in from ManageBac."
              action={<Button size="sm" variant="primary" onClick={onOpenClasses}>Choose classes</Button>}
            />
          ) : (
            <TasksSection
              now={now}
              status={status}
              view={view}
              onViewChange={onViewChange}
              selectedId={chosen?.kind === "task" ? chosen.id : null}
              onSelect={(id) => onChoose({ kind: "task", id })}
              preferences={preferences}
              onSync={onSync}
              syncing={syncing}
            />
          )}
        </div>
      </div>

      <aside aria-label="Your subjects and what syncs" className="min-w-0 xl:sticky xl:top-6">
        {subjects.length ? (
          <section className="school-slip" aria-labelledby="school-subjects-heading">
            <h3 id="school-subjects-heading" className="school-slip-heading">
              Your subjects
              <button type="button" className="today-link" onClick={onOpenClasses}>
                All classes
              </button>
            </h3>
            <div className="school-tiles school-tiles--narrow">
              {subjects.map((cls) => (
                <ClassTile
                  key={cls.providerClassId}
                  cls={cls}
                  identity={book.of(cls.providerClassId, cls.title)!}
                  due={counts.get(cls.providerClassId) ?? 0}
                  small
                  selected={chosen?.kind === "class" && chosen.id === cls.providerClassId}
                  onSelect={() => onChoose({ kind: "class", id: cls.providerClassId })}
                />
              ))}
            </div>
          </section>
        ) : null}
        <SyncSlip now={now} preferences={preferences} status={status} syncingKind={syncingKind} onSync={onSync} onNotice={onNotice} />
      </aside>
    </div>
  );
}
