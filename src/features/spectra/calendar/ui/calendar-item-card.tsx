"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { layerRoot } from "@/components/ui/layer-root";
import { useMutation } from "convex/react";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { useQuery } from "../../data/use-kept-query";
import { useAuthedArgs } from "../../data/use-authed-args";
import { TaskLinks } from "../../components/task/task-links";
import { toast } from "@/components/ui/toast";
import { LockKeyhole } from "@/components/icons/glyph-icons";
import { Icon } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Popover, PopoverAnchor, PopoverClose, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { SpectraStoredText } from "../../components/conversation-part";
import { spectraBus } from "../../events";
import { useLifeLanding } from "../../life/use-life";
import { plainTextFromStored } from "../../rich-content";
import { dueLabel } from "../../school/school-model";
import type { DeadlineClass } from "../../school/use-deadline-classes";
import { formatDay, formatTime, isDeadline, isReschedulable, layerFor } from "../domain/item-format";
import { CALENDAR_LAYERS, type CalendarItem } from "../domain/model";
import { Segmented } from "@/components/ui/segmented";
import { isOwnEntry, MakePlanButton, OwnNotes, OwnTitle, richNotes } from "./own-item-fields";

/** What was opened on the week, and where it sat when it was. */
export type OpenedCalendarItem = { item: CalendarItem; anchor: DOMRect };

/**
 * An event or block of time opens beside itself, on the week, rather than in a
 * panel of its own: the week stays whole, and the details go when the week is
 * touched again. Plans and school tasks open as their task instead.
 */
export function CalendarItemCard({
  opened,
  schoolClass,
  timezone,
  onCommit,
  onRemove,
  onChangeOutside,
  onRemoveOutside,
  onMerge,
  onPlan,
  onClose,
}: {
  onChangeOutside: OutsideChange;
  onRemoveOutside: OutsideRemove;
  opened: OpenedCalendarItem | null;
  schoolClass: DeadlineClass | null;
  timezone: string;
  onCommit: (action: Record<string, unknown>) => Promise<void>;
  onRemove: (item: CalendarItem) => Promise<boolean>;
  /** Time given to a deadline goes back into it. */
  onMerge: (item: CalendarItem) => Promise<void>;
  /** "Make a plan for this" on something the person added. */
  onPlan: (item: CalendarItem) => Promise<void>;
  onClose: () => void;
}) {
  const anchor = opened?.anchor;
  return (
    <Popover open={Boolean(opened)} onOpenChange={(open) => (open ? undefined : onClose())}>
      {/* The anchor holds the block's place on the screen, so it lives on the page itself: inside a
          scaled or moving window "fixed" would be measured from that window instead. */}
      {anchor
        ? createPortal(
            <PopoverAnchor asChild>
              <div
                aria-hidden
                className="pointer-events-none fixed"
                style={{ left: anchor.left, top: anchor.top, width: anchor.width, height: anchor.height }}
              />
            </PopoverAnchor>,
            layerRoot(),
          )
        : null}
      {opened ? (
        <PopoverContent
        sheet
          side="right"
          align="start"
          sideOffset={10}
          className="w-[300px] p-3"
          // Its own confirmation opens over it without taking it away.
          onFocusOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if ((event.target as Element | null)?.closest?.("[role=dialog],[role=alertdialog]")) event.preventDefault();
          }}
        >
          <CalendarItemDetails
            key={opened.item.id}
            item={opened.item}
            schoolClass={schoolClass}
            timezone={timezone}
            onCommit={onCommit}
            onRemove={onRemove}
            onChangeOutside={onChangeOutside}
            onRemoveOutside={onRemoveOutside}
            onMerge={onMerge}
            onPlan={onPlan}
          />
        </PopoverContent>
      ) : null}
    </Popover>
  );
}

function CalendarItemDetails({
  item,
  schoolClass,
  timezone,
  onCommit,
  onRemove,
  onChangeOutside,
  onRemoveOutside,
  onMerge,
  onPlan,
}: {
  onChangeOutside: OutsideChange;
  onRemoveOutside: OutsideRemove;
  item: CalendarItem;
  /** The class it is due in, or works towards. */
  schoolClass: DeadlineClass | null;
  timezone: string;
  onCommit: (action: Record<string, unknown>) => Promise<void>;
  onRemove: (item: CalendarItem) => Promise<boolean>;
  onMerge: (item: CalendarItem) => Promise<void>;
  onPlan: (item: CalendarItem) => Promise<void>;
}) {
  if (item.outside) return <OutsideDetails item={item} timezone={timezone} onChange={onChangeOutside} onRemove={onRemoveOutside} />;
  return <SpectraItemDetails item={item} schoolClass={schoolClass} timezone={timezone} onCommit={onCommit} onRemove={onRemove} onMerge={onMerge} onPlan={onPlan} />;
}

function whenLine(item: CalendarItem, timezone: string, due = false) {
  if (item.startAt === undefined) return "Date only";
  if (item.allDay)
    return item.endAt !== undefined && item.endAt - item.startAt > 86_400_000
      ? `${formatDay(item.startAt, timezone)} – ${formatDay(item.endAt - 1, timezone)}, all day` // The end is exclusive.
      : `${formatDay(item.startAt, timezone)}, all day`;
  return `${due ? "Due " : ""}${formatDay(item.startAt, timezone)}, ${formatTime(item.startAt, timezone)}${item.endAt !== undefined && item.endAt !== item.startAt && !due ? ` – ${formatTime(item.endAt, timezone)}` : ""}`;
}

/**
 * Work and a note kept with an event Spectra doesn't own (an outside event, a
 * lesson): stored by the event's identity, so they stay when the event's copy
 * leaves the cache (04, "Where the data lives").
 */
function KeptWork({ linkKey, title }: { linkKey: string; title: string }) {
  const kept = useQuery(api.calendarLayers.links, useAuthedArgs({ key: linkKey }, "account"));
  const attach = useMutation(api.calendarLayers.attach);
  const ids = (kept?.workIds ?? []).map(String);
  return (
    <div className="calendar-card-kept">
      <TaskLinks
        ids={ids}
        canEdit
        onChange={(next) => {
          const added = next.find((id) => !ids.includes(id));
          const gone = ids.find((id) => !next.includes(id));
          void attach({
            key: linkKey,
            title,
            ...(added ? { workId: added as Id<"spectraArtifacts"> } : {}),
            ...(gone ? { detach: gone as Id<"spectraArtifacts"> } : {}),
          }).catch(() => toast.error("That didn't save. Try again."));
        }}
      />
    </div>
  );
}

const PROVIDER_NAME = { google: "Google Calendar", microsoft: "Outlook" } as const;

type OutsideWhich = "this" | "all";
export type OutsideChange = (item: CalendarItem, change: Record<string, unknown>, which?: OutsideWhich) => Promise<void>;
export type OutsideRemove = (item: CalendarItem, which: OutsideWhich) => Promise<boolean>;

/** Notes Spectra has whole and plain. Longer ones, and formatted ones, are written where they live. */
const NOTES_HERE = 240;

/** An event from another calendar: changed there and here at once when it is theirs alone, read here when it isn't. */
function OutsideDetails({ item, timezone, onChange, onRemove }: { item: CalendarItem; timezone: string; onChange: OutsideChange; onRemove: OutsideRemove }) {
  const outside = item.outside!;
  const [which, setWhich] = useState<OutsideWhich>("this");
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const own = outside.event;
  const change = (fields: Record<string, unknown>) =>
    onChange(item, fields, which).catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : "That didn't save. Try again.");
      throw error;
    });
  const stretch = (minutes: number) =>
    void change({ endAt: Math.max(item.startAt! + 15 * 60_000, item.endAt! + minutes * 60_000), startAt: item.startAt }).catch(() => undefined);
  const ref = useRef<HTMLDivElement>(null);
  useLifeLanding(ref, `calendar:${item.id}`);
  const where = outside.provider ? PROVIDER_NAME[outside.provider] : undefined;
  return (
    <div ref={ref} aria-label={`${item.title} details`} className="calendar-card">
      <div className="calendar-card-bar">
        <span className="calendar-card-kind">
          {outside.provider ? <Icon name={outside.provider === "google" ? "google" : "outlook"} size={13} /> : <Icon name="link" size={13} />}
          <span className="h-3 w-[3px] rounded-full" style={{ background: outside.ink }} />
          <span className="truncate">{outside.layerName}</span>
          {own ? null : <LockKeyhole className="size-3 shrink-0" aria-label="Read only here" />}
        </span>
        {outside.webUrl ? (
          <IconButton icon="external" size="compact" label={`Open in ${where ?? "its calendar"}`} onClick={() => window.open(outside.webUrl, "_blank", "noopener,noreferrer")} />
        ) : null}
        {own ? <IconButton icon="trash" size="compact" label={`Take off ${where}`} onClick={() => setAsking(true)} /> : null}
        <PopoverClose asChild>
          <IconButton icon="close" size="compact" label="Close" />
        </PopoverClose>
      </div>
      <div className="calendar-card-title">{own ? <OwnTitle value={item.title} onSave={(title) => change({ title })} /> : <h2>{item.title}</h2>}</div>
      <p className="calendar-card-time">
        {whenLine(item, timezone)}
        {own && !item.allDay && item.endAt !== undefined && item.endAt !== item.startAt ? (
          <span className="calendar-card-length" role="group" aria-label="Duration">
            <button type="button" aria-label="30 minutes shorter" onClick={() => stretch(-30)}>−30</button>
            <button type="button" aria-label="30 minutes longer" onClick={() => stretch(30)}>+30</button>
          </span>
        ) : null}
      </p>
      {own?.repeats ? (
        <Segmented
          size="compact"
          label="Which dates a change is for"
          value={which}
          onChange={setWhich}
          options={[{ value: "this", label: "Only this one" }, { value: "all", label: "Every one" }]}
        />
      ) : null}
      {item.location ? (
        <p className="calendar-card-line">
          <Icon name="location" size={13} />
          {item.location}
        </p>
      ) : null}
      {outside.also.length ? (
        <p className="calendar-card-line calendar-card-also">
          {outside.also.map((other) => (
            <span key={other.layerName}>
              <i style={{ background: other.ink }} aria-hidden />
              Also in {other.layerName}
            </span>
          ))}
        </p>
      ) : null}
      {own && (outside.description?.length ?? 0) < NOTES_HERE ? (
        <OwnNotes value={outside.description ?? ""} onSave={(notes) => change({ notes })} />
      ) : outside.description ? (
        <p className="calendar-card-description">{outside.description}</p>
      ) : null}
      {outside.guests ? <p className="calendar-card-source">Other people are invited, so it is changed in {where ?? "its calendar"}, which tells them.</p> : null}
      <KeptWork linkKey={outside.linkKey} title={item.title} />
      {own ? (
        <ConfirmDialog
          open={asking}
          title={which === "all" ? `Remove every “${item.title}”?` : `Remove “${item.title}”?`}
          detail={which === "all" ? `The whole repeating event comes off ${where}, on every date.` : own.repeats ? `Only this date comes off ${where}. The others stay.` : `It comes off ${where} too.`}
          confirmLabel="Remove"
          destructive
          pending={removing}
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setRemoving(true);
            void onRemove(item, which).then((removed) => {
              setRemoving(false);
              if (!removed) setAsking(false);
            });
          }}
        />
      ) : null}
      {where && outside.webUrl ? (
        <a className="calendar-card-open" href={outside.webUrl} target="_blank" rel="noopener noreferrer">
          <Icon name={outside.provider === "google" ? "google" : "outlook"} size={14} />
          {own ? "Open" : "Change it"} in {where}
        </a>
      ) : null}
    </div>
  );
}

function SpectraItemDetails({
  item,
  schoolClass,
  timezone,
  onCommit,
  onRemove,
  onMerge,
  onPlan,
}: {
  item: CalendarItem;
  schoolClass: DeadlineClass | null;
  timezone: string;
  onCommit: (action: Record<string, unknown>) => Promise<void>;
  onRemove: (item: CalendarItem) => Promise<boolean>;
  onMerge: (item: CalendarItem) => Promise<void>;
  onPlan: (item: CalendarItem) => Promise<void>;
}) {
  // Something the person added: its title, notes and links are written right here.
  const own = isOwnEntry(item);
  const edit = (fields: Record<string, unknown>) => onCommit({ action: "editPersonalItem", itemId: item.id, ...fields });
  const layer = CALENDAR_LAYERS.find((candidate) => candidate.key === layerFor(item))!;
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // The block it was opened from grows into these details.
  useLifeLanding(ref, `calendar:${item.id}`);
  // School records belong to their source; everything a person placed here
  // (events, scheduled work) can be taken off again.
  const removable = !item.sourceLocked;
  // Notes arrive as editor HTML or Markdown from a plan, Spectra or ManageBac:
  // they are drawn by the shared renderer, and an empty editor value shows nothing.
  const hasNotes = item.notes ? Boolean(plainTextFromStored(item.notes)) : false;
  const due = isDeadline(item);
  // Time given to a school task says which task it is for and when that is due.
  const towards = item.kind === "scheduled_work_block" ? schoolClass?.task : undefined;
  const work = item.kind === "scheduled_work_block";
  // Time given to a task, and a task of one's own, are checked off (and back on).
  const checkable = work || item.kind === "task";
  const completed = item.status === "completed";
  // A moment (a task due then) moves but has no length to change.
  const resizable = isReschedulable(item) && !due && !item.allDay && item.startAt !== undefined && item.endAt !== undefined;
  const resize = (minutes: number) =>
    void onCommit({
      action: "resizeWorkBlock",
      itemId: item.id,
      endAt: Math.max(item.startAt! + 15 * 60_000, item.endAt! + minutes * 60_000),
      expectedRevision: item.revision,
    });
  return (
    <div ref={ref} aria-label={`${item.title} details`} className="calendar-card">
      {/* What it belongs to, and what can be done with it, in one line along the top. */}
      <div className="calendar-card-bar">
        <span className="calendar-card-kind">
          <span className="h-3 w-[3px] rounded-full" style={{ background: schoolClass?.identity?.ink ?? layer.color }} />
          <span className="truncate">{schoolClass?.identity?.name ?? layer.label}</span>
          {item.sourceLocked ? <LockKeyhole className="size-3 shrink-0" /> : null}
        </span>
        {(item.id.startsWith("lesson:") || own ? [] : item.linkedWorkIds).map((workId) => (
          <IconButton
            key={workId}
            icon="openSide"
            size="compact"
            label={workId === item.planArtifactId ? "Open plan" : "Open linked artifact"}
            data-life-launch
            onClick={() => spectraBus.command("work.open", { workId })}
          />
        ))}
        {item.source?.url ? (
          <IconButton
            icon="external"
            size="compact"
            label={`Open in ${item.source.provider}`}
            onClick={() => window.open(item.source!.url, "_blank", "noreferrer")}
          />
        ) : null}
        {removable ? <IconButton icon="trash" size="compact" label="Remove from Calendar" onClick={() => setConfirmRemove(true)} /> : null}
        <PopoverClose asChild>
          <IconButton icon="close" size="compact" label="Close" />
        </PopoverClose>
      </div>
      <div className="calendar-card-title">
        {checkable ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={completed}
            aria-label={completed ? "Mark as not done" : "Mark as done"}
            title={completed ? "Mark as not done" : "Mark as done"}
            onClick={() =>
              void onCommit({
                action: "completeWorkBlock",
                itemId: item.id,
                expectedRevision: item.revision,
                ...(completed ? { done: false } : {}),
              })
            }
            className="calendar-card-check"
          >
            {completed ? <Icon name="check" size={14} /> : null}
          </button>
        ) : null}
        {own ? (
          <OwnTitle value={item.title} done={completed} onSave={(title) => edit({ title })} />
        ) : (
          <h2 className={cn(completed && "text-[var(--text-tertiary)] line-through")}>{item.title}</h2>
        )}
      </div>
      <p className="calendar-card-time">
        {whenLine(item, timezone, due)}
        {resizable ? (
          <span className="calendar-card-length" role="group" aria-label="Duration">
            <button type="button" aria-label="30 minutes shorter" onClick={() => resize(-30)}>−30</button>
            <button type="button" aria-label="30 minutes longer" onClick={() => resize(30)}>+30</button>
          </span>
        ) : null}
      </p>
      {towards && towards.title.trim() !== item.title.trim() ? (
        <p className="calendar-card-line">
          For {towards.title}
          {towards.dueAt ? `, ${dueLabel(towards.dueAt, Date.now())?.toLocaleLowerCase() ?? ""}` : ""}
        </p>
      ) : towards?.dueAt ? (
        <p className="calendar-card-line">{dueLabel(towards.dueAt, Date.now())}</p>
      ) : null}
      {/* Time dragged out of a deadline can go back into it (or be dropped on it). */}
      {item.officialDeadlineItemId ? (
        <button type="button" className="calendar-card-merge" onClick={() => void onMerge(item)}>
          <Icon name="undo" size={13} />
          Merge back into the deadline
        </button>
      ) : null}
      {item.location ? (
        <p className="calendar-card-line">
          <Icon name="location" size={13} />
          {item.location}
        </p>
      ) : null}
      {own && !richNotes(item.notes) ? (
        <OwnNotes value={item.notes ?? ""} onSave={(notes) => edit({ notes })} />
      ) : hasNotes ? (
        <div className="calendar-card-notes">
          <SpectraStoredText value={item.notes!} className="text-ui" />
        </div>
      ) : null}
      {item.id.startsWith("lesson:") ? <KeptWork linkKey={item.id} title={item.title} /> : null}
      {own ? (
        <div className="calendar-card-own">
          <TaskLinks ids={item.linkedWorkIds} canEdit onChange={(ids) => void edit({ linkedArtifactIds: ids })} />
          <MakePlanButton title={item.title} linked={item.linkedWorkIds} onPlan={() => onPlan(item)} />
        </div>
      ) : null}
      {item.copiedFrom ? (
        <p className="calendar-card-source">Copied from {item.copiedFrom.app} on {formatDay(item.copiedFrom.at, timezone)}</p>
      ) : null}
      {item.source && !item.id.startsWith("lesson:") ? (
        <p className="calendar-card-source">
          {item.source.provider} sets the official time. Give it time of your own with a plan.
        </p>
      ) : null}
      <ConfirmDialog
        open={confirmRemove}
        title={`Remove “${item.title}”?`}
        detail={
          work
            ? "The scheduled time is removed from Calendar. The plan itself is kept and can be placed again."
            : item.kind === "task"
              ? "This task is removed from your Calendar."
              : "This event is removed from your Calendar."
        }
        confirmLabel="Remove"
        destructive
        pending={removing}
        onCancel={() => setConfirmRemove(false)}
        onConfirm={() => {
          setRemoving(true);
          void onRemove(item).then((removed) => {
            setRemoving(false);
            if (!removed) setConfirmRemove(false);
          });
        }}
      />
    </div>
  );
}
