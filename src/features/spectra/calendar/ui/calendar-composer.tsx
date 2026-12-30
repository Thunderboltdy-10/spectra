"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, Plus } from "@/components/icons/glyph-icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { toast } from "@/components/ui/toast";
import { DayField, TimeField } from "@/components/ui/when-fields";
import { addDays, todayKey, type DayKey } from "@/components/ui/when";
import { beginCreation } from "../../life/use-life";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { dayThere, type CalendarLayer } from "../data/use-calendar-layers";
import { calendarPost } from "../data/calendar-post";

/*
 * Adding something to the Calendar (CALENDAR.md, "Tasks"). Whatever it is,
 * it becomes a task: a title and a day, and then how it sits in that day.
 * The whole day (at the top of the day, above the hours), due at a time (a
 * deadline), or from one time to another (it fills those hours; an end
 * before its start runs past midnight). It opens as a task sheet after.
 */

type Kind = "personal_event" | "task";
type When = "day" | "due" | "span";

export type CalendarDraft = {
  kind: Kind;
  title: string;
  startAt: number;
  endAt?: number;
  allDay?: boolean;
  /** One of their own Google or Outlook calendars. None: Spectra. */
  layerId?: string;
};

/** Writes a draft where it was asked for: Spectra, or a calendar of theirs outside it. */
export async function createIn(layerId: string | undefined, draft: Omit<CalendarDraft, "layerId">, timezone: string) {
  if (!layerId) return calendarPost({ action: "createPersonalItem", ...draft, timezone });
  const whole = dayThere(draft.startAt);
  return calendarPost({
    action: "addOutside", layerId, title: draft.title, timezone, requestId: crypto.randomUUID(),
    ...(draft.allDay ? { allDay: true, startAt: whole, endAt: whole + 86_400_000 } : { startAt: draft.startAt, endAt: draft.endAt ?? draft.startAt }),
  });
}

const SPECTRA = "spectra";
/** Where the last one went is where the next one goes, on this device. */
const PLACE_KEY = "spectra-calendar-new-in";
const lastPlace = () => {
  try {
    return window.localStorage.getItem(PLACE_KEY) ?? SPECTRA;
  } catch {
    return SPECTRA;
  }
};

/** A day and time on this device's clock. */
function localInstant(day: DayKey, time: string) {
  const [year, month, date] = day.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  return new Date(year!, month! - 1, date!, hour, minute).getTime();
}

function nextHour(now: number) {
  const hour = new Date(now).getHours() + 1;
  return hour > 23 ? null : `${String(hour).padStart(2, "0")}:00`;
}

function laterBy(time: string, minutes: number) {
  const [hour, minute] = time.split(":").map(Number);
  const total = (hour! * 60 + minute! + minutes) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function minutesOf(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return hour! * 60 + minute!;
}

/** Where a right-click on the calendar asked for it: that day, and the time when it was on the hours. */
export type ComposerPlace = { day: DayKey; time?: string };

export function CalendarComposer({
  open,
  at,
  places,
  onClose,
  onCreate,
  onDraft,
}: {
  /** Their calendars: the ones they can write to are offered beside Spectra. */
  places?: readonly CalendarLayer[];
  open: boolean;
  at?: ComposerPlace | null;
  onClose: () => void;
  /** What it would add as it's being written, so the calendar can show it in place; null when closed. */
  onDraft?: (draft: CalendarDraft | null) => void;
  /** Writes it; a rejection is shown here and the composer stays open. */
  onCreate: (draft: CalendarDraft) => Promise<void>;
}) {
  const [when, setWhen] = useState<When>("day");
  const [title, setTitle] = useState("");
  const [day, setDay] = useState<DayKey>(() => todayKey());
  const [start, setStart] = useState("09:00");
  const [end, setEnd] = useState("10:00");
  const [dueAt, setDueAt] = useState("17:00");
  const [busy, setBusy] = useState(false);
  const writable = (places ?? []).filter((layer) => layer.kind === "calendar" && layer.writable && layer.shown && layer.connection);
  const [picked, setPicked] = useState<string | null>(null);
  const place = writable.some((layer) => layer.id === (picked ?? lastPlace())) ? (picked ?? lastPlace()) : SPECTRA;

  useEffect(() => {
    if (!open) return;
    const now = Date.now();
    const hour = nextHour(now);
    setTitle("");
    if (at) {
      // A task at the time that was pressed, an hour long if it becomes an event.
      setWhen(at.time ? "due" : "day");
      setDay(at.day);
      setStart(at.time ?? "09:00");
      setEnd(laterBy(at.time ?? "09:00", 60));
      setDueAt(at.time ?? "17:00");
      return;
    }
    setWhen("day");
    setDay(hour ? todayKey(now) : addDays(todayKey(now), 1));
    setStart(hour ?? "09:00");
    setEnd(laterBy(hour ?? "09:00", 60));
    setDueAt("17:00");
  }, [open, at]);

  const event = when === "span";
  const overnight = event && minutesOf(end) <= minutesOf(start);
  const changeStart = (next: string) => {
    if (!next) return;
    // The event keeps its length when its start moves.
    const length = (minutesOf(end) - minutesOf(start) + 24 * 60) % (24 * 60) || 60;
    setStart(next);
    setEnd(laterBy(next, length));
  };

  const draftOf = (): CalendarDraft => event
      ? {
          kind: "personal_event",
          title,
          startAt: localInstant(day, start),
          endAt: localInstant(overnight ? addDays(day, 1) : day, end),
        }
      : when === "due"
        ? { kind: "task", title, startAt: localInstant(day, dueAt), endAt: localInstant(day, dueAt) }
        : { kind: "task", title, startAt: localInstant(day, "23:59"), allDay: true };

  const draftKey = open ? JSON.stringify(draftOf()) : "";
  useEffect(() => {
    onDraft?.(draftKey ? (JSON.parse(draftKey) as CalendarDraft) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the draft, by its value.
  }, [draftKey]);

  const submit = () => {
    const draft = { ...draftOf(), ...(place === SPECTRA ? {} : { layerId: place }) };
    setBusy(true);
    const creation = beginCreation({ into: "item" });
    void onCreate(draft)
      .then(() => creation.land())
      .catch((error) => {
        creation.cancel();
        toast.error(error instanceof Error ? error.message : "Could not add it to your calendar.");
      })
      .finally(() => setBusy(false));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent className="calendar-composer max-w-[440px] gap-0 p-5">
        <form
          onSubmit={(formEvent) => {
            formEvent.preventDefault();
            if (title.trim() && !busy) submit();
          }}
        >
          <div className="calendar-composer-head">
            <DialogTitle>Add to your calendar</DialogTitle>
          </div>
          <input
            autoFocus
            required
            aria-label="Title"
            placeholder="Football practice, revise chapter 4, hand in the essay"
            value={title}
            onChange={(change) => setTitle(change.target.value)}
            className="calendar-composer-title"
          />
          <div className="calendar-composer-when">
            <DayField label="Day" value={day} onChange={setDay} />
            <Segmented
              size="compact"
              label="How it sits in the day"
              value={when}
              onChange={setWhen}
              options={[
                { value: "day", label: "All day" },
                { value: "due", label: "Due at" },
                { value: "span", label: "From – to" },
              ]}
            />
            {event ? (
              <div className="calendar-composer-hours">
                <TimeField label="Starts" value={start} onChange={changeStart} />
                <span aria-hidden>–</span>
                <TimeField label="Ends" value={end} onChange={(next) => next && setEnd(next)} from={start} />
              </div>
            ) : when === "due" ? (
              <TimeField label="Due time" value={dueAt} onChange={(next) => next && setDueAt(next)} />
            ) : null}
          </div>
          <p className="calendar-composer-hint">
            {event
              ? overnight
                ? "It ends the next morning."
                : "It fills those hours. Drag it later to move or stretch it."
              : when === "due"
                ? "A deadline: it is due at that time."
                : "It sits at the top of the day, above the hours."}
          </p>
          {writable.length ? (
            <label className="calendar-composer-place">
              In
              <Select
                value={place}
                onValueChange={(next) => {
                  setPicked(next);
                  try {
                    window.localStorage.setItem(PLACE_KEY, next);
                  } catch {
                    // Kept for this time only.
                  }
                }}
              >
                <SelectTrigger aria-label="Which calendar it goes in">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SPECTRA}>Spectra</SelectItem>
                  {writable.map((layer) => (
                    <SelectItem key={layer.id} value={layer.id}>
                      {layer.connection?.nickname} · {layer.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          ) : null}
          <DialogFooter className="mt-5">
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={busy || !title.trim()}>
              {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
              Add
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
