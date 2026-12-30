"use client";

import { create } from "zustand";
import { whenFrom, type ScheduleWhen } from "../../../../shared/schedules";

/*
 * What of the schedules is open: one's results, or the form that makes or
 * changes one (docs/product/SCHEDULES.md). Both open over the page they were
 * asked for on, wherever that is.
 */

export type ScheduleDraft = { /** The one being changed. */ id?: string; words: string; when: ScheduleWhen | null };

type State = { draft: ScheduleDraft | null; open: string | null };

export const useOpenSchedule = create<State>()(() => ({ draft: null, open: null }));

export const openSchedule = (id: string) => useOpenSchedule.setState({ open: id });
export const newSchedule = () => useOpenSchedule.setState({ draft: { words: "", when: null } });
export const changeSchedule = (row: { id: string; words: string; when: ScheduleWhen }) => useOpenSchedule.setState({ draft: { id: row.id, words: row.words, when: row.when } });

export const clockHere = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * "Do this every Monday", pressed under a reply: the form, filled in with what
 * was asked there and when those words say. Nothing is made until it is saved.
 */
export function openScheduleDraft({ words, asked }: { words: string; asked: string; threadId?: string }) {
  useOpenSchedule.setState({ draft: { words: asked.trim(), when: whenFrom(words, Date.now(), clockHere()) } });
}
