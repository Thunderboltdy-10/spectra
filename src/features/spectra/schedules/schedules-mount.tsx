"use client";

import { readyPart, usePartHere } from "../shell/ready-part";
import { useOpenSchedule } from "./open-schedule";

const Form = readyPart(() => import("./schedule-form").then((module) => module.ScheduleForm), () => null);
const Result = readyPart(() => import("./schedule-result").then((module) => module.ScheduleResult), () => null);

const closeForm = () => useOpenSchedule.setState({ draft: null });
const closeResult = () => useOpenSchedule.setState({ open: null });

/** A schedule's result and the form that makes one, over whichever page asked for them. */
export function SchedulesMount() {
  const { draft, open } = useOpenSchedule();
  const form = usePartHere(Form, draft !== null);
  const result = usePartHere(Result, open !== null);
  return (
    <>
      {open && result ? <Result key={open} id={open} onClose={closeResult} /> : null}
      {draft && form ? <Form key={draft.id ?? draft.words} draft={draft} onClose={closeForm} /> : null}
    </>
  );
}
