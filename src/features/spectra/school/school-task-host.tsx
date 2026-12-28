"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { layerRoot } from "@/components/ui/layer-root";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Icon } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { spectraBus } from "../events";
import { readyPart, whenSettled } from "../shell/ready-part";

/* The frame a task opens in on any page. The task itself (school-task-card.tsx) is read once the page has settled. */

const SchoolTaskBody = readyPart<{ recordId: string }>(() => import("./school-task-card").then((module) => module.SchoolTaskBody), TaskGhost);

export const prepareSchoolTask = () => SchoolTaskBody.prepare();

export function TaskGhost() {
  return (
    <div data-life-ghost className="school-task-ghost" role="status" aria-label="Opening the task">
      <Skeleton bar className="h-3 w-24" />
      <Skeleton bar className="h-8 w-4/5" />
      <Skeleton bar className="h-4 w-1/2" />
      <Skeleton bar className="mt-3 h-20 w-full" />
    </div>
  );
}

/**
 * The card a task opens in, beside the page. One at a time: opening another
 * task swaps it in place. Escape or the close button puts it away; going to
 * another page does too.
 */
export function SchoolTaskCardHost() {
  const [recordId, setRecordId] = useState<string | null>(null);
  const pathname = usePathname();
  const reduce = useReducedMotion();
  const cardRef = useRef<HTMLDivElement>(null);
  const shownOn = useRef(pathname);

  useEffect(() => whenSettled(() => void prepareSchoolTask()), []);

  useEffect(() => spectraBus.handle("task.open", ({ recordId: next }) => {
    shownOn.current = window.location.pathname;
    setRecordId(next);
  }), []);
  useEffect(() => {
    if (pathname !== shownOn.current) setRecordId(null);
  }, [pathname]);
  useEffect(() => {
    if (!recordId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("[role=dialog][data-state=open]:not(.school-task-card)")) setRecordId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [recordId]);
  useEffect(() => {
    if (recordId) cardRef.current?.focus({ preventScroll: true });
  }, [recordId]);

  const motionProps = useMemo(
    () =>
      reduce
        ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
        : {
            initial: { opacity: 0, x: 28, scale: 0.98 },
            animate: { opacity: 1, x: 0, scale: 1, transition: { type: "spring" as const, stiffness: 420, damping: 34 } },
            exit: { opacity: 0, x: 20, transition: { duration: 0.14 } },
          },
    [reduce],
  );

  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence mode="wait">
      {recordId ? (
        <motion.div
          key={recordId}
          ref={cardRef}
          tabIndex={-1}
          role="dialog"
          aria-label="Task"
          className="school-task-card"
          {...motionProps}
        >
          <button type="button" className="school-task-close" aria-label="Close" onClick={() => setRecordId(null)}>
            <Icon name="close" size={16} />
          </button>
          <div className="school-task-scroll">
            <SchoolTaskBody recordId={recordId} />
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    layerRoot(),
  );
}
