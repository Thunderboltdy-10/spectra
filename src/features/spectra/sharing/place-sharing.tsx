"use client";

import { useState, type CSSProperties } from "react";
import type { FunctionReturnType } from "convex/server";
import { Award, CheckCircle2, CircleDashed, CircleDot } from "@/components/icons/glyph-icons";
import { useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useQuery } from "../data/use-kept-query";
import { useAuthedArgs } from "../data/use-authed-args";
import { ShelfSection } from "../organization/shelf-fold";
import { assignmentHref } from "./assignment-page";
import { MiniRing } from "./hand-in-bar";
import { SharedSlip, sentCopyHref } from "./shared-with-me";
import { MEMBER_STATE_WORDS, dueLine, scoreWords } from "./sharing-words";

/*
 * What was given in a class or group (11-sharing.md, "In the class"): its
 * assignments, each with where the person stands (or, for its leader, how
 * many have handed in), and the copies sent to everyone in it.
 */

type PlaceAssignment = FunctionReturnType<typeof api.assignments.inPlace>[number];
const SHOWN = 4;

export function PlaceSharing({ workspaceId, level = 3 }: { workspaceId?: string; level?: 2 | 3 }) {
  const args = useAuthedArgs(workspaceId ? { workspaceId: workspaceId as Id<"spectraWorkspaces"> } : "skip");
  const assignments = useQuery(api.assignments.inPlace, args);
  const copies = useQuery(api.sentCopies.inPlace, args);
  const router = useRouter();
  const [allAssignments, setAllAssignments] = useState(false);
  const [allCopies, setAllCopies] = useState(false);
  return (
    <>
      {assignments?.length ? (
        <ShelfSection foldKey="place:assignments" id="place-assignments" level={level} title="Assignments" count={assignments.length}>
          <ol className="place-assignments">
            {(allAssignments ? assignments : assignments.slice(0, SHOWN)).map((row, index) => (
              <li key={row.assignmentId} style={{ "--row-index": index } as CSSProperties}>
                <AssignmentRow row={row} onOpen={() => router.push(assignmentHref(row.assignmentId))} />
              </li>
            ))}
          </ol>
          {assignments.length > SHOWN ? (
            <button type="button" className="today-link mt-3 inline-block" aria-expanded={allAssignments} onClick={() => setAllAssignments((open) => !open)}>
              {allAssignments ? "Show fewer" : `Show all ${assignments.length}`}
            </button>
          ) : null}
        </ShelfSection>
      ) : null}
      {copies?.length ? (
        <ShelfSection foldKey="place:sent" id="place-sent" level={level} title="Shared in this class" count={copies.length}>
          <ul className="shared-slips">
            {(allCopies ? copies : copies.slice(0, SHOWN)).map((item, index) => (
              <li key={item.key} style={{ "--slip-index": index } as CSSProperties}>
                <SharedSlip
                  item={item}
                  onOpen={() => (item.keptArtifactId ? router.push(`/library/${item.keptArtifactId}`) : item.sentCopyId ? router.push(sentCopyHref(item.sentCopyId)) : undefined)}
                />
              </li>
            ))}
          </ul>
          {copies.length > SHOWN ? (
            <button type="button" className="today-link mt-3 inline-block" aria-expanded={allCopies} onClick={() => setAllCopies((open) => !open)}>
              {allCopies ? "Show fewer" : `Show all ${copies.length}`}
            </button>
          ) : null}
        </ShelfSection>
      ) : null}
    </>
  );
}

const STATE_GLYPH = { not_started: CircleDashed, started: CircleDot, handed_in: CheckCircle2, returned: Award } as const;

function AssignmentRow({ row, onOpen }: { row: PlaceAssignment; onOpen: () => void }) {
  const due = dueLine(row.dueAt);
  if (row.leader)
    return (
      <button type="button" className="place-assignment" data-fresh={row.fresh > 0 || undefined} onClick={onOpen}>
        <MiniRing share={row.members ? row.handedIn / row.members : 0} />
        <span className="place-assignment-title">{row.title}</span>
        <span className="place-assignment-meta">
          {row.handedIn} of {row.members} handed in
          {row.toReturn ? <span className="place-assignment-badge">{row.toReturn} to return</span> : null}
        </span>
        {due ? <span className="place-assignment-due">{due}</span> : null}
      </button>
    );
  const Glyph = STATE_GLYPH[row.state];
  return (
    <button type="button" className="place-assignment" data-state={row.state} data-late={row.late || undefined} onClick={onOpen}>
      <Glyph className="place-assignment-glyph size-4" aria-hidden />
      <span className="place-assignment-title">{row.title}</span>
      <span className="place-assignment-meta">
        {row.state === "returned" && row.score !== undefined ? `Returned, ${scoreWords(row.score, row.maxScore)}` : MEMBER_STATE_WORDS[row.state]}
        {row.late && row.state !== "returned" ? <span className="place-assignment-badge is-late">Late</span> : null}
      </span>
      {due && row.state !== "handed_in" && row.state !== "returned" ? <span className="place-assignment-due">{due}</span> : null}
    </button>
  );
}
