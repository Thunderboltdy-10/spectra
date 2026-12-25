"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { IssueEntry, IssueMark } from "@/components/ui/issue-mark";
import { OverflowMenu, type OverflowItem } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { hereForReturn, type CloudProvider } from "../../connectors/cloud-links";
import { startConnect } from "../../connectors/start-connect";
import { CALENDAR_LAYERS, type CalendarLayerKey } from "../domain/model";
import { addLocalDays, startOfLocalDay, startOfLocalWeek } from "../domain/local-days";
import { layerInk, type CalendarLayer, type LayersState, type useCalendarLayers } from "../data/use-calendar-layers";
import { syncNowFailure } from "../../sync/manual-sync";

/*
 * Calendar's left column (04, "Layers sidebar"): a small month to jump with,
 * then every calendar as a coloured layer, grouped by where it comes from.
 * The rows are the same filter as Tasks' (calendar-filter.ts): pressing one
 * filters to it, pressing more adds them, "All" shows everything again.
 * Resting on a layer lights its events in the week and quiets the rest.
 */

const PALETTE = ["blue", "green", "violet", "orange", "red", "yellow"] as const;
const COLOUR_NAME: Record<(typeof PALETTE)[number], string> = { blue: "Blue", green: "Green", violet: "Violet", orange: "Orange", red: "Red", yellow: "Yellow" };
const PROVIDER_LABEL: Record<CloudProvider, string> = { google: "Google", microsoft: "Outlook", notion: "Notion" };

/** Spectra's own layers and the school's, as the sidebar names them, with the filter id each one is. */
const OWN_LAYERS: ReadonlyArray<{ key: CalendarLayerKey; id: string; label: string }> = [
  { key: "personal", id: "events", label: "Events" },
  { key: "tasks", id: "spectra", label: "Tasks" },
  { key: "work", id: "work", label: "Planned work" },
];
const SCHOOL_LAYERS: ReadonlyArray<{ key: CalendarLayerKey; id: string; label: string }> = [
  { key: "classes", id: "lessons", label: "Lessons" },
  { key: "deadlines", id: "deadlines", label: "Deadlines" },
];
const inkOf = (key: CalendarLayerKey) => CALENDAR_LAYERS.find((layer) => layer.key === key)?.color ?? "var(--text-tertiary)";

export type Spotlight = { layer: string } | null;

export function CalendarSidebar({
  focusedStart,
  span,
  busyDays,
  onJump,
  picked,
  onPick,
  classes,
  layers,
  onSpotlight,
  feedUrl,
  hasSchool,
}: {
  focusedStart: number;
  span: number;
  /** Days (local midnight) with something on them, for the small month's dots. */
  busyDays: ReadonlySet<number>;
  onJump: (day: number) => void;
  /** The shared filter (calendar-filter.ts): none picked is everything. */
  picked: ReadonlySet<string>;
  onPick: (id: string) => void;
  /** The student's classes, to filter lessons and deadlines by. */
  classes: ReadonlyArray<{ name: string; ink: string }>;
  layers: ReturnType<typeof useCalendarLayers>;
  onSpotlight: (layer: string | null) => void;
  feedUrl: (token: string) => string;
  hasSchool: boolean;
}) {
  const state = layers.state;
  const calendars = (state?.layers ?? []).filter((layer) => layer.kind === "calendar");
  const schoolLinks = calendars.filter((layer) => layer.school);
  const linkLayers = calendars.filter((layer) => !layer.school && layer.source === "link");
  const groups = new Map<string, { name: string; provider: CloudProvider; ink: string; layers: CalendarLayer[] }>();
  for (const layer of calendars) {
    if (!layer.connection || layer.school) continue;
    const key = String(layer.connection.id);
    const group = groups.get(key) ?? { name: layer.connection.nickname, provider: layer.connection.provider as CloudProvider, ink: layerInk(layer.connection.colour), layers: [] };
    group.layers.push(layer);
    groups.set(key, group);
  }
  const accounts = [...groups.entries()];
  /** A row shows while nothing is picked, or it (or a group it sits in) is. */
  const shows = (...ids: string[]) => !picked.size || ids.some((id) => picked.has(id));
  const serverHidden = calendars.some((layer) => !layer.school && !layer.shown);
  const pickOutside = (layer: CalendarLayer) => {
    // A calendar hidden before the filter came in shows again when it is picked.
    if (!layer.shown) void layers.setShown({ layerId: layer.id, shown: true }).catch(() => toast.error("That didn't change. Try again."));
    onPick(`layer:${layer.id}`);
  };
  const all = () => {
    onPick("all");
    if (serverHidden) void layers.showAll({}).catch(() => toast.error("That didn't change. Try again."));
  };

  return (
    <nav className="cal-side" aria-label="Calendars">
      <MiniMonth focusedStart={focusedStart} span={span} busyDays={busyDays} onJump={onJump} />

      <ul className="cal-layers">
        <FilterRow id="all" name="All" icon="layers" on={!picked.size} shown onFilter={all} />
      </ul>

      <LayerGroup title="Spectra" ink="var(--brand-primary)" menu={<FeedMenu layers={layers} feedUrl={feedUrl} />}>
        {OWN_LAYERS.map(({ key, id, label }) => (
          <FilterRow key={key} id={id} spot={key} name={label} ink={inkOf(key)} on={picked.has(id)} shown={shows(id)} onFilter={onPick} onSpotlight={onSpotlight} />
        ))}
      </LayerGroup>

      {hasSchool ? (
        <LayerGroup title="School" ink="var(--accent-mint)">
          <FilterRow id="school" name="All" ink="var(--accent-mint)" on={picked.has("school")} shown={shows("school")} onFilter={onPick} />
          {SCHOOL_LAYERS.map(({ key, id, label }) => (
            <FilterRow key={key} id={id} spot={key} name={label} ink={inkOf(key)} locked on={picked.has(id)} shown={shows(id, "school")} onFilter={onPick} onSpotlight={onSpotlight} />
          ))}
          {classes.map((entry) => (
            <FilterRow key={entry.name} id={`class:${entry.name}`} name={entry.name} ink={entry.ink} on={picked.has(`class:${entry.name}`)} shown={shows(`class:${entry.name}`, "school")} onFilter={onPick} />
          ))}
          {schoolLinks.map((layer) => (
            <OutsideLayerRow key={layer.id} layer={layer} layers={layers} on={picked.has(`layer:${layer.id}`)} shown={layer.shown && shows(`layer:${layer.id}`, "school")} onSpotlight={onSpotlight} onPick={() => pickOutside(layer)} />
          ))}
        </LayerGroup>
      ) : null}

      {accounts.map(([id, group]) => (
        <LayerGroup key={id} title={group.name} ink={group.ink} mark={group.provider === "microsoft" ? "outlook" : (group.provider as IconName)}>
          {group.layers.length > 1 ? <FilterRow id={`account:${id}`} name="All" ink={group.ink} on={picked.has(`account:${id}`)} shown={shows(`account:${id}`)} onFilter={onPick} /> : null}
          {group.layers.map((layer) => (
            <OutsideLayerRow key={layer.id} layer={layer} layers={layers} on={picked.has(`layer:${layer.id}`)} shown={layer.shown && shows(`layer:${layer.id}`, `account:${id}`)} onSpotlight={onSpotlight} onPick={() => pickOutside(layer)} />
          ))}
        </LayerGroup>
      ))}

      {linkLayers.length ? (
        <LayerGroup title="Calendar links" ink="var(--text-tertiary)" mark="link">
          {linkLayers.map((layer) => (
            <OutsideLayerRow key={layer.id} layer={layer} layers={layers} on={picked.has(`layer:${layer.id}`)} shown={layer.shown && shows(`layer:${layer.id}`)} onSpotlight={onSpotlight} onPick={() => pickOutside(layer)} />
          ))}
        </LayerGroup>
      ) : null}

      <div className="cal-side-foot">
        <AddCalendar layers={layers} state={state} />
      </div>
    </nav>
  );
}

// ------------------------------------------------------------------ small month

const WEEKDAY_NARROW = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });
const MONTH_YEAR = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const DAY_LONG = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });

function MiniMonth({ focusedStart, span, busyDays, onJump }: { focusedStart: number; span: number; busyDays: ReadonlySet<number>; onJump: (day: number) => void }) {
  // Browsing the small month lasts until the big page moves; then it follows the page again.
  const [browsed, setBrowsed] = useState<{ month: number; from: number } | null>(null);
  // A month page starts in the week before the 1st; its middle is the month it shows.
  const pageMonth = span >= 28 ? addLocalDays(focusedStart, 14) : focusedStart;
  const anchor = new Date(browsed && browsed.from === focusedStart ? browsed.month : pageMonth);
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const first = startOfLocalWeek(new Date(year, month, 1).getTime());
  const cells = Array.from({ length: 42 }, (_, index) => addLocalDays(first, index));
  const rows = cells[35]! >= new Date(year, month + 1, 1).getTime() ? 5 : 6;
  const today = startOfLocalDay(Date.now());
  const rangeEnd = addLocalDays(focusedStart, span);
  const step = (by: number) => setBrowsed({ month: new Date(year, month + by, 1).getTime(), from: focusedStart });
  const weekdays = Array.from({ length: 7 }, (_, index) => WEEKDAY_NARROW.format(addLocalDays(first, index)));
  return (
    <div className="cal-mini">
      <div className="cal-mini-head">
        <span className="cal-mini-title">{MONTH_YEAR.format(anchor)}</span>
        <IconButton icon="chevronLeft" size="compact" label="Previous month" onClick={() => step(-1)} />
        <IconButton icon="chevronRight" size="compact" label="Next month" onClick={() => step(1)} />
      </div>
      <div className="cal-mini-grid" role="grid" aria-label="Choose a day">
        {weekdays.map((day, index) => (
          <span key={`w${index}`} className="cal-mini-weekday" aria-hidden>
            {day}
          </span>
        ))}
        {cells.slice(0, rows * 7).map((day) => {
          const inRange = day >= focusedStart && day < rangeEnd;
          const date = new Date(day);
          return (
            <button
              key={day}
              type="button"
              className="cal-mini-day"
              data-out={date.getMonth() !== month || undefined}
              data-today={day === today || undefined}
              data-in-range={inRange || undefined}
              data-range-start={(inRange && (day === focusedStart || date.getDay() === 1)) || undefined}
              data-range-end={(inRange && (addLocalDays(day, 1) === rangeEnd || date.getDay() === 0)) || undefined}
              aria-label={DAY_LONG.format(date)}
              aria-current={day === today ? "date" : undefined}
              onClick={() => {
                setBrowsed(null);
                onJump(day);
              }}
            >
              <span>{date.getDate()}</span>
              {busyDays.has(day) ? <i aria-hidden /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ layers

export function LayerGroup({ title, ink, mark, menu, children }: { title: string; ink: string; mark?: IconName; menu?: ReactNode; children: ReactNode }) {
  return (
    <section className="cal-group" style={{ "--group-ink": ink } as CSSProperties}>
      <header className="cal-group-head">
        {mark ? <Icon name={mark} size={14} className="cal-group-mark" /> : <span className="cal-group-stripe" aria-hidden />}
        <h3>{title}</h3>
        {menu}
      </header>
      <ul className="cal-layers">{children}</ul>
    </section>
  );
}

/**
 * One row of either side column (Calendar and Tasks): pressing filters to it,
 * pressing more adds them. Its tint says it is picked; its dot is full while
 * what it holds shows, a ring while the filter leaves it out.
 */
export function FilterRow({
  id,
  name,
  ink,
  icon,
  count,
  on,
  shown,
  spot,
  locked,
  issue,
  busy,
  onFilter,
  onSpotlight,
  menu,
  onMenu,
}: {
  id: string;
  name: string;
  ink?: string;
  icon?: IconName;
  count?: number;
  on: boolean;
  shown: boolean;
  /** The layer key the week lights while resting on the row. */
  spot?: string;
  locked?: boolean;
  issue?: ReactNode;
  busy?: boolean;
  onFilter: (id: string) => void;
  onSpotlight?: (layer: string | null) => void;
  menu?: readonly OverflowItem<string>[];
  onMenu?: (key: string) => void;
}) {
  return (
    <li
      className="cal-filter"
      data-on={on || undefined}
      data-shown={shown || undefined}
      style={{ "--filter-ink": ink ?? "var(--text-secondary)" } as CSSProperties}
      onPointerEnter={spot && onSpotlight ? () => shown && onSpotlight(spot) : undefined}
      onPointerLeave={spot && onSpotlight ? () => onSpotlight(null) : undefined}
    >
      <button type="button" className="cal-filter-button" aria-pressed={on} onClick={() => onFilter(id)}>
        {icon ? <Icon name={icon} size={15} className="cal-filter-icon" /> : <span className="cal-filter-dot" data-busy={busy || undefined} aria-hidden />}
        <span className="cal-filter-name">{name}</span>
        {locked ? <Icon name="locked" size={12} className="cal-filter-lock" label="Read only" /> : null}
        {count ? <span className="cal-filter-count">{count}</span> : null}
      </button>
      {issue}
      {menu?.length && onMenu ? <OverflowMenu label={`${name} options`} items={menu} onSelect={onMenu} size={24} triggerClassName="cal-filter-more" /> : null}
    </li>
  );
}

function OutsideLayerRow({
  layer,
  layers,
  on,
  shown,
  onSpotlight,
  onPick,
}: {
  layer: CalendarLayer;
  layers: ReturnType<typeof useCalendarLayers>;
  on: boolean;
  shown: boolean;
  onSpotlight: (layer: string | null) => void;
  onPick: () => void;
}) {
  const provider = layer.connection?.provider;
  const openIn = provider === "google" ? "Open Google Calendar" : provider === "microsoft" ? "Open Outlook" : undefined;
  const run = (work: Promise<unknown>, failed = "That didn't change. Try again.") => void work.catch((error) => toast.error(syncNowFailure(error, failed)));
  const items: OverflowItem<string>[] = [
    ...(!layer.school
      ? [{ key: "colour", label: "Colour", icon: "theme" as IconName, items: PALETTE.map((colour) => ({ key: `colour:${colour}`, label: COLOUR_NAME[colour], checked: layer.colour === colour })) }]
      : []),
    ...(!layer.school ? [{ key: "duplicates", label: "Hide events also in another calendar", checked: layer.hideDuplicates }] : []),
    ...(layer.source !== "link" ? [{ key: "declined", label: "Show declined invitations", checked: layer.showDeclined }] : []),
    ...(openIn ? [{ key: "open", label: openIn, icon: "external" as IconName, divided: true }] : []),
    { key: "sync", label: "Sync now", icon: "retry", divided: !openIn },
    ...(!layer.school ? [{ key: "remove", label: "Remove from Spectra", icon: "remove" as IconName }] : []),
  ];
  const issue =
    layer.state === "no_access" || layer.state === "failed" ? (
      <IssueMark tone={layer.state === "no_access" ? "danger" : "warning"} label={`${layer.name} needs you`} size="xs" align="end">
        <IssueEntry
          tone={layer.state === "no_access" ? "danger" : "warning"}
          title={layer.source === "link" ? "This link stopped answering" : layer.state === "no_access" ? "Spectra can't read this calendar any more" : "This calendar didn't refresh"}
          actions={
            layer.state === "no_access" && layer.connection ? (
              <Button size="sm" variant="primary" onClick={() => startConnect(layer.connection!.provider as CloudProvider, hereForReturn(), { abilities: ["calendar", "tasks"], connectionId: String(layer.connection!.id) })}>
                Reconnect {PROVIDER_LABEL[layer.connection.provider as CloudProvider]}
              </Button>
            ) : (
              <Button size="sm" variant="primary" onClick={() => run(layers.syncNow({ layerId: layer.id }))}>
                Try again
              </Button>
            )
          }
        >
          {layer.itemCount ? "What it showed before stays until it's back." : null}
        </IssueEntry>
      </IssueMark>
    ) : layer.state === "too_big" ? (
      <IssueMark tone="info" label="Very large calendar" size="xs" align="end">
        <IssueEntry tone="info" title="Showing the nearest 2,000 events" actions={<Button size="sm" variant="secondary" onClick={() => run(layers.setOptions({ layerId: layer.id, hideDuplicates: true }))}>Hide its copies</Button>}>
          Events further out show as you get closer to them.
        </IssueEntry>
      </IssueMark>
    ) : null;
  return (
    <FilterRow
      id={`layer:${layer.id}`}
      spot={String(layer.id)}
      name={layer.name}
      ink={layerInk(layer.colour)}
      on={on}
      shown={shown}
      locked={!layer.writable}
      busy={layer.state === "syncing"}
      issue={issue}
      onFilter={onPick}
      onSpotlight={onSpotlight}
      menu={items}
      onMenu={(key) => {
        if (key.startsWith("colour:")) return run(layers.setColour({ layerId: layer.id, colour: key.slice(7) }));
        if (key === "duplicates") return run(layers.setOptions({ layerId: layer.id, hideDuplicates: !layer.hideDuplicates }));
        if (key === "declined") return run(layers.setOptions({ layerId: layer.id, showDeclined: !layer.showDeclined }));
        if (key === "open") return window.open(provider === "google" ? "https://calendar.google.com/calendar/r" : "https://outlook.office.com/calendar/", "_blank", "noopener");
        if (key === "sync") return run(layers.syncNow({ layerId: layer.id }).then(() => toast(`Checking ${layer.name}`)));
        if (key === "remove")
          return run(
            layers.remove({ layerId: layer.id }).then(() => toast.success(`${layer.name} is no longer in Spectra. It's still in ${layer.source === "link" ? "the link" : PROVIDER_LABEL[provider as CloudProvider] ?? "its account"}.`)),
          );
      }}
    />
  );
}

// ------------------------------------------------------------------ subscribe link

function FeedMenu({ layers, feedUrl }: { layers: ReturnType<typeof useCalendarLayers>; feedUrl: (token: string) => string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const token = layers.state?.feed?.token;
  const url = token ? feedUrl(token) : "";
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_600);
    } catch {
      toast.error("Couldn't copy. Select the link and copy it yourself.");
    }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="cal-group-action" aria-label="See Spectra's events in another calendar app" title="See Spectra's events in another calendar app">
          <Icon name="share" size={14} />
        </button>
      </PopoverTrigger>
      <PopoverContent sheet align="start" side="right" sideOffset={10} className="cal-feed">
        <p className="cal-feed-title">See Spectra&apos;s events in another calendar</p>
        <p className="cal-feed-detail">Paste this link into Google Calendar, Outlook or your phone. It only shows your own events and planned work, and anyone with the link can see them.</p>
        {token ? (
          <>
            <div className="cal-feed-link">
              <input readOnly value={url} aria-label="Your calendar link" onFocus={(event) => event.currentTarget.select()} />
              <Button size="sm" variant="primary" onClick={() => void copy(url)}>
                <Icon name={copied ? "check" : "copy"} size={14} />
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <div className="cal-feed-actions">
              <button type="button" onClick={() => void layers.resetFeed({}).then(() => toast.success("New link made. The old one stopped working.")).catch(() => toast.error("That didn't work. Try again."))}>
                Make a new link
              </button>
              <button type="button" onClick={() => void layers.stopFeed({}).then(() => toast.success("The link stopped working.")).catch(() => toast.error("That didn't work. Try again."))}>
                Turn off
              </button>
            </div>
          </>
        ) : (
          <Button size="sm" variant="primary" onClick={() => void layers.resetFeed({}).catch(() => toast.error("That didn't work. Try again."))}>
            Make my link
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

// ------------------------------------------------------------------ add calendar

function AddCalendar({ layers, state }: { layers: ReturnType<typeof useCalendarLayers>; state: LayersState | null }) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("");
  const [adding, setAdding] = useState(false);
  const offAccounts = (state?.accounts ?? []).filter((account) => account.calendar !== "ready" && account.calendar !== "syncing");
  const connect = (provider: CloudProvider, connectionId?: string) =>
    startConnect(provider, hereForReturn(), { abilities: ["calendar", "tasks"], ...(connectionId ? { connectionId } : {}) });
  const addLink = async () => {
    const url = link.trim();
    if (!url) return;
    setAdding(true);
    try {
      await layers.addLink({ url });
      setLink("");
      setOpen(false);
      toast.success("Added. Its events appear in a moment.");
    } catch (error) {
      // The server's sentence after its code is already the person's ("Paste the calendar's full web address…").
      const said = (error instanceof Error ? error.message : "").match(/CALENDAR_[A-Z_]+: ([^\n]+)/)?.[1];
      toast.error(said ?? "Couldn't add that link. Check it and try again.");
    } finally {
      setAdding(false);
    }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="cal-add" data-open={open || undefined}>
          <Icon name="add" size={14} />
          Add calendar
        </button>
      </PopoverTrigger>
      <PopoverContent sheet align="start" side="right" sideOffset={10} className="cal-add-sheet">
        <p className="cal-feed-title">Add a calendar</p>
        {offAccounts.length ? (
          <div className="cal-add-section">
            {offAccounts.map((account) => (
              <button key={account.id} type="button" className="cal-add-option" onClick={() => connect(account.provider as CloudProvider, String(account.id))}>
                <Icon name={account.provider === "microsoft" ? "outlook" : (account.provider as IconName)} size={18} />
                <span>
                  <strong>{account.nickname}</strong>
                  <small>Show its calendars and tasks</small>
                </span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="cal-add-section">
          <button type="button" className="cal-add-option" onClick={() => connect("google")}>
            <Icon name="google" size={18} />
            <span>
              <strong>Google Calendar</strong>
              <small>Connect a Google account</small>
            </span>
          </button>
          <button type="button" className="cal-add-option" onClick={() => connect("microsoft")}>
            <Icon name="outlook" size={18} />
            <span>
              <strong>Outlook</strong>
              <small>Connect a Microsoft account</small>
            </span>
          </button>
        </div>
        <form
          className="cal-add-link"
          onSubmit={(event) => {
            event.preventDefault();
            void addLink();
          }}
        >
          <label htmlFor="cal-add-link">Or paste a calendar link</label>
          <div>
            <input id="cal-add-link" value={link} onChange={(event) => setLink(event.target.value)} placeholder="https://…/basic.ics" inputMode="url" autoComplete="off" spellCheck={false} />
            <Button size="sm" variant="primary" type="submit" disabled={!link.trim() || adding}>
              {adding ? "Adding…" : "Add"}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
