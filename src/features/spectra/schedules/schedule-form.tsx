"use client";

import { useMutation, useQuery } from "convex/react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SelectField } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { DayField, TimeField } from "@/components/ui/when-fields";
import { todayKey } from "@/components/ui/when";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { BLANK, HOUR_CHOICES, MAX_WORDS, momentWords, readWhen, readyMadeFor, weekdayName, whenFrom, whenWords, type ScheduleWhen } from "../../../../shared/schedules";
import { clockHere, type ScheduleDraft } from "./open-schedule";
import { scheduleFailure } from "./use-schedules";

/*
 * Making or changing a schedule: one field for what, one for when. A ready-made
 * one fills both in, and the place left for the person's own words is picked
 * out for them to type over.
 */

const WEEK = [0, 1, 2, 3, 4, 5, 6];
const EVERY = [
  { value: "day", label: "Every day" },
  { value: "week", label: "On these days" },
  { value: "hours", label: "Every few hours" },
  { value: "once", label: "Once" },
];

function changeEvery(when: ScheduleWhen, every: string): ScheduleWhen {
  const { time } = when;
  if (every === "hours") return { every, hours: 3, time };
  if (every === "once") return { every, day: todayKey(), time };
  if (every === "week") return { every, days: [(new Date().getDay() + 6) % 7], time };
  return { every: "day", time };
}

export function ScheduleForm({ draft, onClose }: { draft: ScheduleDraft; onClose: () => void }) {
  const make = useMutation(api.schedules.make);
  const change = useMutation(api.schedules.change);
  const has = useQuery(api.schedules.has, draft.id ? "skip" : {});
  const [words, setWords] = useState(draft.words);
  const [name, setName] = useState<string>();
  const [when, setWhen] = useState<ScheduleWhen>(() => draft.when ?? whenFrom("", Date.now(), clockHere()));
  const [saving, setSaving] = useState(false);
  const [choosing, setChoosing] = useState(!draft.id && !draft.words);
  const [key] = useState(() => crypto.randomUUID());
  const field = useRef<HTMLTextAreaElement>(null);
  const offered = choosing && has ? readyMadeFor(has) : [];
  const blank = words.includes(BLANK);
  const usable = readWhen(when);

  const fill = (ready: (typeof offered)[number]) => {
    setWords(ready.words);
    setName(ready.name);
    setWhen(ready.when);
    setChoosing(false);
    window.requestAnimationFrame(() => {
      const at = ready.words.indexOf(BLANK);
      field.current?.focus();
      if (at >= 0) field.current?.setSelectionRange(at, at + BLANK.length);
    });
  };
  const fillBlank = (project: string) => setWords((now) => now.replace(BLANK, `“${project}”`));

  const save = async () => {
    if (!usable || !words.trim() || blank) return;
    setSaving(true);
    const timeZone = clockHere();
    try {
      const saved = draft.id
        ? await change({ scheduleId: draft.id as Id<"schedules">, words, when: usable, timeZone })
        : await make({ key, words, when: usable, timeZone, ...(name ? { name } : {}) });
      if (saved.nextAt) toast.success(`${saved.name}: next ${momentWords(saved.nextAt, Date.now(), timeZone)}.`);
      onClose();
    } catch (error) {
      toast.error(scheduleFailure(error, "It couldn't be saved. Check your connection and try again."));
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="schedule-form max-w-[560px]" onOpenAutoFocus={(event) => { event.preventDefault(); field.current?.focus(); }}>
        <div>
          <DialogTitle className="schedule-form-title">{draft.id ? "Change this schedule" : "New schedule"}</DialogTitle>
          <DialogDescription>Spectra does it by itself, and the result waits for you on Home.</DialogDescription>
        </div>

        <textarea
          ref={field}
          aria-label="What Spectra should do"
          value={words}
          maxLength={MAX_WORDS}
          rows={choosing ? 2 : 4}
          placeholder="What should Spectra do?"
          className="schedule-form-words"
          onChange={(event) => {
            setWords(event.target.value);
            if (!draft.id && !event.target.value.trim()) {
              setChoosing(true);
              setName(undefined);
            } else setChoosing(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void save();
          }}
        />

        {blank && has?.projects.length && /GitHub/.test(words) ? (
          <div className="schedule-form-fill" role="group" aria-label="Which project">
            {has.projects.map((project) => (
              <button key={project} type="button" onClick={() => fillBlank(project)}>{project}</button>
            ))}
          </div>
        ) : null}

        {offered.length ? (
          <ul className="schedule-ready" aria-label="Ready-made schedules">
            {offered.map((ready) => (
              <li key={ready.key}>
                <button type="button" onClick={() => fill(ready)}>
                  <span>{ready.name}</span>
                  <span>{whenWords(ready.when)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="schedule-when" role="group" aria-label="When">
          <SelectField ariaLabel="How often" value={when.every} onChange={(every) => setWhen(changeEvery(when, every))} options={EVERY} className="schedule-when-every" />
          {when.every === "hours" ? (
            <SelectField ariaLabel="Hours between" value={String(when.hours)} onChange={(hours) => setWhen({ ...when, hours: Number(hours) })} options={HOUR_CHOICES.map((hours) => ({ value: String(hours), label: `Every ${hours} hours` }))} />
          ) : null}
          {when.every === "once" ? <DayField label="Day" value={when.day} min={todayKey()} onChange={(day) => setWhen({ ...when, day })} /> : null}
          <span className="schedule-when-at">{when.every === "hours" ? "from" : "at"}</span>
          <TimeField label="Time" value={when.time} onChange={(time) => time && setWhen({ ...when, time })} className="schedule-when-time" />
          {when.every === "week" ? (
            <div className="schedule-days" role="group" aria-label="Days">
              {WEEK.map((day) => {
                const on = when.days.includes(day);
                return (
                  <button key={day} type="button" aria-pressed={on} aria-label={weekdayName(day)} onClick={() => setWhen({ ...when, days: on ? when.days.filter((each) => each !== day) : [...when.days, day] })}>
                    {weekdayName(day).slice(0, 3)}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="schedule-form-foot">
          <p>{blank ? `Put your own words in place of ${BLANK}` : usable ? "It never sends, shares or deletes anything." : "Choose at least one day."}</p>
          <Button variant="primary" onClick={save} disabled={saving || blank || !usable || !words.trim()}>
            Save
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
