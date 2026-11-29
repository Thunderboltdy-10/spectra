"use client";

import { useEffect, useRef, useState } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { toast } from "@/components/ui/toast";

/*
 * School tasks moving out of the Library (convex/taskMoves.ts). The move
 * starts the first time the app opens; when it has moved anything, a note
 * says where the tasks went and offers to put them back. Settings › Storage
 * keeps the same undo for 30 days.
 */

export function useTaskMove() {
  const { isAuthenticated } = useConvexAuth();
  const move = useQuery(api.taskMoves.mine, isAuthenticated ? {} : "skip");
  const undoMove = useMutation(api.taskMoves.undo);
  const [busy, setBusy] = useState(false);
  const undo = async () => {
    setBusy(true);
    try {
      await undoMove({});
      toast.success("Putting your school tasks back in the Library.");
    } catch (error) {
      toast.error(error instanceof Error && error.message.includes(":") ? error.message.split(":").slice(1).join(":").trim() : "Your school tasks couldn't be put back. Try again.");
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
  const notice = useMutation(api.taskMoves.notice);
  const { move, undo } = useTaskMove();
  const told = useRef(false);

  useEffect(() => {
    if (!isAuthenticated || begun) return;
    begun = true;
    void begin({}).catch(() => {
      begun = false;
    });
  }, [isAuthenticated, begin]);

  useEffect(() => {
    if (!move || told.current || move.noticed || !move.canUndo) return;
    told.current = true;
    toast("Your school tasks have left the Library", {
      description: move.plans
        ? "They're in School and on your calendar now. Tasks you'd started on stay in the Library as plans."
        : "They're in School and on your calendar now.",
      duration: 14_000,
      action: { label: "Put back", onClick: () => void undo() },
    });
    void notice({}).catch(() => {});
  }, [move, notice, undo]);

  return null;
}

/** "13 Dec": when the undo runs out. */
export function undoDay(at: number) {
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(at);
}
