"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { StudioNote } from "../../components/studio-note";
import { timeAgo } from "../devices-model";
import { useHub } from "../hub-context";
import { startOfDay, visibleDone, type QueueItem } from "../hub-model";
import { inkStyle, QueueButtons, QueueGlyph, shortWhen } from "./queue-ui";

type Filter = "all" | "up" | "down" | "needs";

const WAITING_SHOWN = 6;
const HISTORY_PAGE = 40;

/*
 * Activity (PLAN.md): what is on its way on one side, what already happened on
 * the other. A file keeps its row as it goes: it waits, then crosses from one
 * end to the other while it moves, then lands at the top of the history, so it
 * can be followed. Only this computer's own history is kept here; other
 * computers keep theirs.
 */
export function ActivitySection() {
  const hub = useHub();
  const { queue, now, here, model } = hub;
  const [filter, setFilter] = useState<Filter>(hub.focus.filter === "needs" ? "needs" : "all");
  const [showChecks, setShowChecks] = useState(false);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [allWaiting, setAllWaiting] = useState(false);
  const board = useRef<HTMLDivElement>(null);
  useTravel(board);

  const keep = (item: QueueItem) => filter === "all" || (filter === "needs" ? item.column === "needs" : (item.toward ?? item.way) === filter);
  const needs = queue.needs.filter((item) => filter === "all" || filter === "needs" || keep(item));
  const moving = queue.now.filter(keep);
  const waiting = queue.next.filter(keep);
  const done = visibleDone(queue, here?.syncLog ?? [], showChecks).filter((item) => filter === "all" || (filter === "needs" ? item.way === "stuck" || item.way === "both" : keep(item)));
  const unfinished = queue.next.length + queue.now.length;
  const still = !needs.length && !moving.length && !waiting.length;
  const toggle = (id: string) => setOpenRow(openRow === id ? null : id);

  return (
    <div className="hub-activity">
      <Segmented
        label="Show"
        value={filter}
        onChange={setFilter}
        options={[
          { value: "all", label: "Everything" },
          { value: "up", label: "To Spectra" },
          { value: "down", label: here ? "To this computer" : "To computers" },
          { value: "needs", label: queue.needs.length ? `Needs you (${queue.needs.length})` : "Needs you" },
        ]}
        className="hub-activity-filter"
      />
      {!hub.online ? (
        <StudioNote artifactId="devices" identity="offline" tone="warning" keep="visit">
          {unfinished ? `You're offline. ${unfinished === 1 ? "1 change is" : `${unfinished} changes are`} waiting and go as soon as you're back.` : "You're offline. Changes wait and go as soon as you're back."}
        </StudioNote>
      ) : null}

      <div ref={board} className="act-board" data-still={still || undefined}>
        <div className="act-live">
          {still ? (
            <div className="act-still">
              <Icon name="done" size={20} />
              <p>
                <span>{filter === "needs" ? "Nothing needs you" : "Everything is in step"}</span>
                {queue.lastCheckedAt ? <span className="act-still-when">Looked through {timeAgo(queue.lastCheckedAt, now)}</span> : null}
                {queue.today.up || queue.today.down ? (
                  <span className="act-still-when">
                    Today: {[queue.today.up ? `${queue.today.up} sent to Spectra` : null, queue.today.down ? `${queue.today.down} saved here` : null].filter(Boolean).join(", ")}
                  </span>
                ) : null}
              </p>
            </div>
          ) : null}
          {needs.length ? (
            <Part title="Needs you" count={needs.length} tone="needs">
              {needs.map((item) => (
                <li key={item.id} className="act-need" data-track={item.track} data-way={item.way}>
                  <QueueGlyph item={item} size={16} />
                  <div className="min-w-0 flex-1">
                    <p className="act-name">
                      {item.title} <span className="act-reason">{item.reason}</span>
                    </p>
                    {item.detail ? <p className="act-detail">{item.detail}</p> : null}
                    <QueueButtons item={item} size="xs" />
                  </div>
                </li>
              ))}
            </Part>
          ) : null}
          {moving.length ? (
            <Part title="Moving now" count={moving.length}>
              {moving.map((item) => (
                <Moving key={item.track} item={item} now={now} computer={here?.name ?? "Computer"} />
              ))}
            </Part>
          ) : null}
          {waiting.length ? (
            <Part title="Waiting" count={waiting.length}>
              {(allWaiting ? waiting : waiting.slice(0, WAITING_SHOWN)).map((item) => {
                const open = openRow === item.id;
                return (
                  <li key={item.id} className="act-row" data-track={item.track} data-way={item.way} data-open={open || undefined} style={inkStyle(item)}>
                    <button type="button" className="act-row-main" aria-expanded={open} onClick={() => toggle(item.id)}>
                      <QueueGlyph item={item} size={14} />
                      <span className="act-name">{item.title}</span>
                      <span className="act-reason">{item.reason}</span>
                    </button>
                    {open ? (
                      <div className="act-row-more">
                        <p className="act-detail">{item.detail ?? (item.computer ? `On ${item.computer}.` : null)}</p>
                        <QueueButtons item={item} size="xs" />
                      </div>
                    ) : null}
                  </li>
                );
              })}
              {waiting.length > WAITING_SHOWN ? (
                <li>
                  <Button variant="ghost" size="sm" className="hub-action-xs" onClick={() => setAllWaiting(!allWaiting)}>
                    {allWaiting ? "Show fewer" : `Show ${waiting.length - WAITING_SHOWN} more`}
                  </Button>
                </li>
              ) : null}
            </Part>
          ) : null}
        </div>

        <section className="act-history" aria-labelledby="act-history">
          <header className="act-head">
            <h2 id="act-history" className="hub-heading">
              History
            </h2>
            {here?.live ? (
              <label className="act-checks">
                <input type="checkbox" checked={showChecks} onChange={(event) => setShowChecks(event.target.checked)} />
                Show routine checks
              </label>
            ) : null}
          </header>
          <History key={`${filter}:${showChecks}`} items={done} now={now} openRow={openRow} onToggle={toggle} empty={here?.live ? "Nothing yet" : "Connect this computer to see what it did."} />
          {here?.live && model.others.length ? <p className="act-foot">This is what happened on {here.name}. Other computers keep their own history.</p> : null}
        </section>
      </div>
    </div>
  );
}

function Part({ title, count, tone, children }: { title: string; count: number; tone?: "needs"; children: ReactNode }) {
  return (
    <section className="act-part" data-tone={tone} aria-label={title}>
      <header className="act-head">
        <h2 className="hub-heading">{title}</h2>
        <span className="act-count">{count}</span>
      </header>
      <ol>{children}</ol>
    </section>
  );
}

/** Something on its way: where it comes from, where it goes, and how far it is. */
function Moving({ item, now, computer }: { item: QueueItem; now: number; computer: string }) {
  const [since] = useState(() => item.at ?? Date.now());
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const down = item.way === "down";
  const share = item.progress ? Math.min(1, item.progress.synced / Math.max(1, item.progress.total)) : null;
  const machine = item.computer ?? computer;
  return (
    <li className="act-moving" data-track={item.track} data-way={item.way} style={inkStyle(item)}>
      <p className="act-moving-head">
        <span className="act-name">{item.title}</span>
        <span className="act-reason">
          {item.progress ? `${item.progress.synced.toLocaleString()} of ${item.progress.total.toLocaleString()}` : item.reason}
          {seconds >= 5 ? `, ${seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min`}` : ""}
        </span>
      </p>
      {item.way === "check" && share === null ? null : (
        <div className="act-journey" role={share === null ? undefined : "progressbar"} aria-label={share === null ? undefined : item.title} aria-valuemin={share === null ? undefined : 0} aria-valuemax={share === null ? undefined : item.progress!.total} aria-valuenow={share === null ? undefined : item.progress!.synced}>
          <span className="act-journey-end">{down ? "Spectra" : machine}</span>
          <span className="act-journey-line" data-known={share !== null || undefined} aria-hidden>
            <span style={share === null ? undefined : { width: `${Math.max(2, share * 100)}%` }} />
          </span>
          <span className="act-journey-end">{down ? machine : "Spectra"}</span>
        </div>
      )}
      {item.actions.length ? <QueueButtons item={item} size="xs" /> : null}
    </li>
  );
}

function dayLabel(at: number, now: number) {
  const today = startOfDay(now);
  if (at >= today) return "Today";
  if (at >= today - 86_400_000) return "Yesterday";
  return new Date(at).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}

function History({ items, now, openRow, onToggle, empty }: { items: QueueItem[]; now: number; openRow: string | null; onToggle: (id: string) => void; empty: string }) {
  const [shown, setShown] = useState(HISTORY_PAGE);
  if (!items.length) return <p className="hub-quiet">{empty}</p>;
  const days: Array<{ label: string; items: QueueItem[] }> = [];
  for (const item of items.slice(0, shown)) {
    const label = dayLabel(item.at ?? now, now);
    const day = days[days.length - 1];
    if (day?.label === label) day.items.push(item);
    else days.push({ label, items: [item] });
  }
  return (
    <>
      {days.map((day) => (
        <div key={day.label} className="act-day">
          <h3 className="act-day-label">{day.label}</h3>
          <ol>
            {day.items.map((item) => {
              const open = openRow === item.id;
              return (
                <li key={item.id} className="act-row" data-track={item.track} data-way={item.way} data-open={open || undefined} style={inkStyle(item)}>
                  <button type="button" className="act-row-main" aria-expanded={open} onClick={() => onToggle(item.id)}>
                    <QueueGlyph item={item} size={14} />
                    <span className="act-name">{item.title}</span>
                    <span className="act-reason">
                      {item.reason}
                      {item.repeats ? `, ${item.repeats + 1} times` : ""}
                    </span>
                    <time className="act-when" dateTime={item.at ? new Date(item.at).toISOString() : undefined} title={item.at ? new Date(item.at).toLocaleString() : undefined}>
                      {item.at ? shortWhen(item.at, now) : ""}
                    </time>
                  </button>
                  {open && item.detail ? (
                    <div className="act-row-more">
                      <p className="act-detail">{item.detail}</p>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </div>
      ))}
      {items.length > shown ? (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setShown(shown + HISTORY_PAGE)}>
          Show more
        </Button>
      ) : null}
    </>
  );
}

/*
 * A row that changes place slides there from where it was, by its track, so a
 * file is seen going from waiting to moving to the history. Nothing else moves
 * by itself, and under reduced motion everything just is.
 */
function useTravel(board: React.RefObject<HTMLDivElement | null>) {
  const places = useRef(new Map<string, { x: number; y: number; part: Element | null }>());
  useLayoutEffect(() => {
    const root = board.current;
    if (!root) return;
    const origin = root.getBoundingClientRect();
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, { x: number; y: number; part: Element | null }>();
    root.querySelectorAll<HTMLElement>("[data-track]").forEach((row) => {
      const key = row.dataset.track!;
      if (next.has(key)) return;
      const rect = row.getBoundingClientRect();
      if (!rect.height) return;
      const place = { x: rect.left - origin.left, y: rect.top - origin.top, part: row.parentElement };
      next.set(key, place);
      const before = places.current.get(key);
      if (reduced || !before || before.part === place.part || typeof row.animate !== "function") return;
      row.animate([{ transform: `translate(${before.x - place.x}px, ${before.y - place.y}px)` }, { transform: "none" }], {
        duration: 520,
        easing: "cubic-bezier(0.22, 0.9, 0.24, 1)",
      });
      row.dataset.landed = "";
      window.setTimeout(() => delete row.dataset.landed, 1600);
    });
    places.current = next;
  });
}
