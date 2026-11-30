"use client";

import { useEffect, useRef, useState } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { toast } from "@/components/ui/toast";

/*
 * Tasks moving out of the Library (convex/taskMoves.ts): school tasks, and
 * tasks the person added by hand ("hand"). Each move starts the first time
 * the app opens; when it has moved anything, a note says where the tasks
 * went and offers to put them back. Settings › Storage keeps the same undo
 * for 30 days.
 */

export type TaskMoveRound = "hand" | undefined;

const WORDS = {
  school: { which: "school tasks", gone: "Your school tasks have left the Library", where: "They're in School and on your calendar now." },
  hand: { which: "tasks", gone: "Your tasks have left the Library", where: "They're on Tasks and your calendar now, with their notes." },
};

export function taskMoveWords(round: TaskMoveRound) {
  return WORDS[round ?? "school"];
}

export function useTaskMove(round?: TaskMoveRound) {
  const { isAuthenticated } = useConvexAuth();
  const args = round ? { round } : {};
  const move = useQuery(api.taskMoves.mine, isAuthenticated ? args : "skip");
  const undoMove = useMutation(api.taskMoves.undo);
  const [busy, setBusy] = useState(false);
  const words = taskMoveWords(round);
  const undo = async () => {
    setBusy(true);
    try {
      await undoMove(args);
      toast.success(`Putting your ${words.which} back in the Library.`);
    } catch (error) {
      toast.error(error instanceof Error && error.message.includes(":") ? error.message.split(":").slice(1).join(":").trim() : `Your ${words.which} couldn't be put back. Try again.`);
    } finally {
      setBusy(false);
    }
  };
  return { move: move ?? null, undo, busy };
}

let begun = false;

export function TaskMoveMount() {
  const { isAuthenticated } = useConvexAuth();
  const begin = useMutation(api.taskMoves.begin);

  useEffect(() => {
    if (!isAuthenticated || begun) return;
    begun = true;
    void begin({}).catch(() => {
      begun = false;
    });
  }, [isAuthenticated, begin]);

  return (
    <>
      <TaskMoveNote />
      <TaskMoveNote round="hand" />
    </>
  );
}

/** The one note a move gives, once, while it can still be undone. */
function TaskMoveNote({ round }: { round?: TaskMoveRound }) {
  const notice = useMutation(api.taskMoves.notice);
  const { move, undo } = useTaskMove(round);
  const told = useRef(false);
  useEffect(() => {
    if (!move || told.current || move.noticed || !move.canUndo) return;
    told.current = true;
    const words = taskMoveWords(round);
    toast(words.gone, {
      description: move.plans ? `${words.where} Tasks you'd started on stay in the Library as plans.` : words.where,
      duration: 14_000,
      action: { label: "Put back", onClick: () => void undo() },
    });
    void notice(round ? { round } : {}).catch(() => {});
  }, [move, notice, undo, round]);
  return null;
}

/** "13 Dec": when the undo runs out. */
export function undoDay(at: number) {
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(at);
}
