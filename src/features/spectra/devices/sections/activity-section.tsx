"use client";

import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { timeAgo } from "../devices-model";
import { useHub } from "../hub-context";
import { startOfDay, visibleDone, type QueueColumn, type QueueItem } from "../hub-model";
import { inkStyle, QueueButtons, QueueGlyph, shortWhen } from "./queue-ui";

type Filter = "all" | "up" | "down" | "needs";

const COLUMNS: Array<{ id: QueueColumn; title: string; empty: string }> = [
  { id: "needs", title: "Needs you", empty: "Nothing needs you" },
  { id: "next", title: "Up next", empty: "Nothing waiting" },
  { id: "now", title: "Now", empty: "All quiet" },
  { id: "done", title: "Done", empty: "Nothing yet" },
];

const LANE_PAGE_SIZE = 12;

/*
 * Activity (PLAN.md): a live queue laid out as a conveyor that reads left to
 * right, the way things travel on the bridge band. A row keeps its place in
 * the world as it moves: when a file goes from Up next to Now to Done, its
 * row travels across instead of blinking out and in.
 */
export function ActivitySection() {
  const hub = useHub();
  const { queue, now, model, here } = hub;
  const [filter, setFilter] = useState<Filter>(hub.focus.filter === "needs" ? "needs" : "all");
  const [computer, setComputer] = useState<string>("all");
  const [showChecks, setShowChecks] = useState(false);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const devices = useMemo(() => [...(here ? [here] : []), ...model.others], [here, model.others]);
  const chosen = devices.find((device) => (device.isThisComputer ? "this" : device.id) === computer);

  const keep = (item: QueueItem) => {
    if (chosen && item.computer && item.computer !== chosen.name) return false;
    if (chosen && !chosen.isThisComputer && item.column === "done") return false;
    if (filter === "up") return item.way === "up";
    if (filter === "down") return item.way === "down";
    return true;
  };
  const columns: Record<QueueColumn, QueueItem[]> = {
    needs: queue.needs.filter(keep),
    next: filter === "needs" ? [] : queue.next.filter(keep),
    now: filter === "needs" ? [] : queue.now.filter(keep),
    done: filter === "needs" ? [] : visibleDone(queue, here?.syncLog ?? [], showChecks).filter(keep),
  };

  useConveyor(board);

  const waiting = queue.next.length + queue.now.length;
  return (
    <div className="hub-activity">
      <div className="hub-activity-bar">
        <div className="hub-segments" role="radiogroup" aria-label="Show">
          {(
            [
              ["all", "Everything", null],
              ["up", "To Spectra", "arrowUp"],
              ["down", "To computers", "arrowDown"],
              ["needs", "Needs you", "problem"],
            ] as const
          ).map(([id, label, icon]) => (
            <button key={id} type="button" role="radio" aria-checked={filter === id} className="hub-segment" data-way={id} onClick={() => setFilter(id)}>
              {icon ? <Icon name={icon} size={13} /> : null}
              {label}
              {id === "needs" && queue.needs.length ? <span className="hub-segment-count">{queue.needs.length}</span> : null}
            </button>
          ))}
        </div>
        {devices.length > 1 ? (
          <label className="hub-select">
            <span className="sr-only">Computer</span>
            <select value={computer} onChange={(event) => setComputer(event.target.value)}>
              <option value="all">All computers</option>
              {devices.map((device) => (
                <option key={device.id ?? "this"} value={device.isThisComputer ? "this" : (device.id ?? device.name)}>
                  {device.name}
                </option>
              ))}
            </select>
            <Icon name="chevronDown" size={14} />
          </label>
        ) : null}
      </div>

      {!hub.online ? (
        <p className="hub-offline-band" role="status">
          <Icon name="offline" size={16} />
          {waiting ? `You're offline. ${waiting === 1 ? "1 change is" : `${waiting} changes are`} waiting and go as soon as you're back.` : "You're offline. Changes wait and go as soon as you're back."}
        </p>
      ) : null}

      <div ref={board} className="hub-conveyor" data-filter={filter}>
        {COLUMNS.map((column) => {
          const items = columns[column.id];
          if (filter === "needs" && column.id !== "needs") return null;
          return (
            <section key={column.id} className="hub-lane" data-column={column.id}>
              <header className="hub-lane-head">
                <h3 id={`hub-lane-${column.id}`}>
                  {column.id === "now" && items.length ? <Icon name="syncing" size={15} animate /> : null}
                  {column.title}
                </h3>
                {column.id !== "done" && items.length ? <span className="hub-lane-count">{items.length}</span> : null}
                {column.id === "done" && queue.lastCheckedAt ? <span className="hub-lane-note">Checked {timeAgo(queue.lastCheckedAt, now)}</span> : null}
              </header>
              <ActivityLane key={`${filter}:${computer}:${column.id === "done" && showChecks}`} id={column.id} items={items}>
                {(page) => column.id === "done" ? (
                  <DoneList items={page} now={now} openRow={openRow} onOpen={setOpenRow} otherComputer={chosen && !chosen.isThisComputer ? chosen.name : null} />
                ) : (
                  <ol className="hub-lane-list">
                    {page.map((item) => (
                      <QueueRow key={item.id} item={item} now={now} open={openRow === item.id || column.id === "needs"} onOpen={setOpenRow} />
                    ))}
                    {!items.length ? <li className="hub-lane-empty">{column.empty}</li> : null}
                  </ol>
                )}
              </ActivityLane>
              {column.id === "done" && here?.live ? (
                <label className="hub-check">
                  <input type="checkbox" checked={showChecks} onChange={(event) => setShowChecks(event.target.checked)} />
                  Show routine checks
                </label>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function ActivityLane({ id, items, children }: {
  id: QueueColumn;
  items: QueueItem[];
  children: (page: QueueItem[]) => ReactNode;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(LANE_PAGE_SIZE);
  const [overflowing, setOverflowing] = useState(false);
  const [atStart, setAtStart] = useState(true);
  const more = shown < items.length;

  useLayoutEffect(() => {
    const box = scroll.current;
    const inner = content.current;
    if (!box || !inner) return;
    const measure = () => {
      if (!box.clientHeight) return;
      const overflows = box.scrollHeight > box.clientHeight + 1;
      setOverflowing(overflows);
      setAtStart(box.scrollTop <= 1);
      if (more && !overflows) setShown((previous) => previous + LANE_PAGE_SIZE);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(box);
    observer?.observe(inner);
    return () => observer?.disconnect();
  }, [more, shown]);

  return (
    <div ref={scroll} className="morning-scroll hub-lane-scroll spectra-thin-scrollbar" data-fade={atStart && (overflowing || more) || undefined}
      role="region" aria-labelledby={`hub-lane-${id}`} tabIndex={overflowing || more ? 0 : undefined} onScroll={(event) => {
        const box = event.currentTarget;
        setAtStart(box.scrollTop <= 1);
        if (more && box.scrollHeight - box.clientHeight - box.scrollTop <= 48) setShown(shown + LANE_PAGE_SIZE);
      }}>
      <div ref={content}>{children(items.slice(0, shown))}</div>
    </div>
  );
}

function QueueRow({ item, now, open, onOpen }: { item: QueueItem; now: number; open: boolean; onOpen: (id: string | null) => void }) {
  const percent = item.progress ? Math.floor((item.progress.synced / Math.max(1, item.progress.total)) * 100) : null;
  return (
    <li className="hub-row" data-track={item.track} data-column={item.column} data-way={item.way} data-open={open || undefined} style={inkStyle(item)}>
      <button type="button" className="hub-row-main" aria-expanded={open} onClick={() => onOpen(open ? null : item.id)}>
        <QueueGlyph item={item} />
        <span className="hub-row-title">{item.title}</span>
        {item.at && item.column !== "needs" ? <time className="hub-row-when">{shortWhen(item.at, now)}</time> : null}
      </button>
      <span className="hub-row-reason">
        {item.reason}
        {item.computer && item.column !== "done" ? <span className="hub-row-computer">, {item.computer}</span> : null}
      </span>
      {item.progress && percent !== null ? (
        <span className="hub-row-progress" role="progressbar" aria-valuemin={0} aria-valuemax={item.progress.total} aria-valuenow={item.progress.synced}>
          <span style={{ width: `${percent}%` }} />
          <span className="hub-row-progress-label">
            {item.progress.synced.toLocaleString()} of {item.progress.total.toLocaleString()}
          </span>
        </span>
      ) : null}
      <div className="hub-fold" data-open={open || undefined}>
        <div className="hub-fold-inner">
          {item.detail ? <p className="hub-row-detail">{item.detail}</p> : null}
          <QueueButtons item={item} size="xs" />
        </div>
      </div>
    </li>
  );
}

function dayLabel(at: number, now: number) {
  const today = startOfDay(now);
  if (at >= today) return "Today";
  if (at >= today - 86_400_000) return "Yesterday";
  return new Date(at).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}

function DoneList({
  items,
  now,
  openRow,
  onOpen,
  otherComputer,
}: {
  items: QueueItem[];
  now: number;
  openRow: string | null;
  onOpen: (id: string | null) => void;
  otherComputer: string | null;
}) {
  if (otherComputer) return <p className="hub-lane-empty">Its history is on {otherComputer}. Open Spectra there to see it.</p>;
  if (!items.length) return <p className="hub-lane-empty">Nothing yet</p>;
  const groups: Array<{ label: string; items: QueueItem[] }> = [];
  for (const item of items) {
    const label = dayLabel(item.at ?? now, now);
    const group = groups[groups.length - 1];
    if (group?.label === label) group.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return (
    <div className="hub-done">
      {groups.map((group) => (
        <div key={group.label} className="hub-done-day">
          <p className="hub-done-label">{group.label}</p>
          <ol className="hub-lane-list">
            {group.items.map((item) => {
              const open = openRow === item.id;
              return (
                <li key={item.id} className="hub-done-row" data-track={item.track} data-way={item.way} data-open={open || undefined} style={inkStyle(item)}>
                  <button type="button" className="hub-done-main" aria-expanded={open} onClick={() => onOpen(open ? null : item.id)}>
                    <QueueGlyph item={item} size={13} />
                    <span className="hub-done-name">{item.title}</span>
                    <span className="hub-done-words">
                      {item.reason}
                      {item.repeats ? <span className="hub-done-repeats"> ×{item.repeats + 1}</span> : null}
                    </span>
                    <time className="hub-done-when" dateTime={item.at ? new Date(item.at).toISOString() : undefined} title={item.at ? new Date(item.at).toLocaleString() : undefined}>
                      {item.at ? shortWhen(item.at, now) : ""}
                    </time>
                  </button>
                  <div className="hub-fold" data-open={open || undefined}>
                    <div className="hub-fold-inner">
                      <p className="hub-row-detail">{item.detail}</p>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </div>
  );
}

/*
 * The conveyor's motion: after every render, each row is compared with where
 * it was (by its track, across columns) and slides from there. A row that is
 * new arrives with a small drop; under reduced motion everything just is.
 */
function useConveyor(board: React.RefObject<HTMLDivElement | null>) {
  const rects = useRef(new Map<string, { x: number; y: number }>());
  const primed = useRef(false);
  useLayoutEffect(() => {
    const root = board.current;
    if (!root) return;
    const origin = root.getBoundingClientRect();
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, { x: number; y: number }>();
    root.querySelectorAll<HTMLElement>("[data-track]").forEach((row) => {
      const key = row.dataset.track!;
      if (next.has(key)) return;
      const rect = row.getBoundingClientRect();
      if (!rect.height) return;
      const scrolled = row.closest<HTMLElement>(".hub-lane-scroll")?.scrollTop ?? 0;
      const at = { x: rect.left - origin.left, y: rect.top - origin.top + scrolled };
      next.set(key, at);
      const before = rects.current.get(key);
      if (reduced || !primed.current || typeof row.animate !== "function") return;
      if (before) {
        const dx = before.x - at.x;
        const dy = before.y - at.y;
        if (Math.abs(dx) + Math.abs(dy) < 2) return;
        const across = Math.abs(dx) > 40;
        row.animate(
          across
            ? [
                { transform: `translate(${dx}px, ${dy}px)`, boxShadow: "0 18px 30px -18px rgb(40 30 20 / 0.45)" },
                { transform: `translate(${dx * 0.35}px, ${dy * 0.35 - 10}px) rotate(-1deg)`, offset: 0.45 },
                { transform: "none", boxShadow: "none" },
              ]
            : [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
          { duration: across ? 720 : 360, easing: "cubic-bezier(0.22, 0.9, 0.24, 1)" },
        );
        if (across) row.dataset.landed = "";
        window.setTimeout(() => delete row.dataset.landed, 900);
      } else {
        row.animate([{ opacity: 0, transform: "translateY(-8px) scale(0.98)" }, { opacity: 1, transform: "none" }], {
          duration: 340,
          easing: "cubic-bezier(0.22, 0.9, 0.24, 1)",
        });
      }
    });
    rects.current = next;
    primed.current = true;
  });
}
