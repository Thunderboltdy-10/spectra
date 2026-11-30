"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { IssueEntry, IssueMark } from "@/components/ui/issue-mark";
import { OverflowMenu, type OverflowItem } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { connectHref, hereForReturn, type CloudProvider } from "../../connectors/cloud-links";
import { CALENDAR_LAYERS, type CalendarLayerKey } from "../domain/model";
import { addLocalDays, startOfLocalDay, startOfLocalWeek } from "../domain/local-days";
import { layerInk, type CalendarLayer, type LayersState, type useCalendarLayers } from "../data/use-calendar-layers";

/*
 * Calendar's left column (04, "Layers sidebar"): a small month to jump with,
 * then every calendar as a coloured layer, grouped by where it comes from.
 * The dot is the switch: full when the layer shows, a ring when it doesn't.
 * Resting on a layer lights its events in the week and quiets the rest.
 */

const PALETTE = ["blue", "green", "violet", "orange", "red", "yellow"] as const;
const COLOUR_NAME: Record<(typeof PALETTE)[number], string> = { blue: "Blue", green: "Green", violet: "Violet", orange: "Orange", red: "Red", yellow: "Yellow" };
const PROVIDER_LABEL: Record<CloudProvider, string> = { google: "Google", microsoft: "Outlook", notion: "Notion" };

/** Spectra's own layers and the school's, as the sidebar names them. */
const OWN_LAYERS: ReadonlyArray<{ key: CalendarLayerKey; label: string }> = [
  { key: "personal", label: "Events" },
  { key: "tasks", label: "Tasks" },
  { key: "work", label: "Planned work" },
];
const SCHOOL_LAYERS: ReadonlyArray<{ key: CalendarLayerKey; label: string }> = [
  { key: "classes", label: "Lessons" },
  { key: "deadlines", label: "Deadlines" },
];
const ONLY: readonly OverflowItem<string>[] = [{ key: "only", label: "Only show this", icon: "target" }];
const inkOf = (key: CalendarLayerKey) => CALENDAR_LAYERS.find((layer) => layer.key === key)?.color ?? "var(--text-tertiary)";

export type Spotlight = { layer: string } | null;

export function CalendarSidebar({
  focusedStart,
  span,
  busyDays,
  onJump,
  hidden,
  onToggleLocal,
  onOnlyLocal,
  onShowAll,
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
  /** Layers hidden on this device: Spectra's own, the school's, and school calendar links (shared, so hidden per person here). */
  hidden: ReadonlySet<string>;
  onToggleLocal: (key: string) => void;
  /** Hides every local layer but `key` (none, for null). */
  onOnlyLocal: (key: string | null) => void;
  onShowAll: () => void;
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

  const onlyOutside = async (layer: CalendarLayer | null) => {
    try {
      await layers.onlyShow({ layerId: layer?.id });
    } catch {
      toast.error("That didn't change. Try again.");
    }
  };
  const onlyLocal = (key: string) => {
    onOnlyLocal(key);
    void onlyOutside(null);
  };
  const onlyOwnLayer = (layer: CalendarLayer) => {
    onOnlyLocal(null);
    void onlyOutside(layer);
  };
  const somethingHidden = hidden.size > 0 || calendars.some((layer) => !layer.school && !layer.shown);

  return (
    <nav className="cal-side" aria-label="Calendars">
      <MiniMonth focusedStart={focusedStart} span={span} busyDays={busyDays} onJump={onJump} />

      <LayerGroup title="Spectra" ink="var(--brand-primary)" menu={<FeedMenu layers={layers} feedUrl={feedUrl} />}>
        {OWN_LAYERS.map(({ key, label }) => (
          <LayerRow
            key={key}
            id={key}
            name={label}
            ink={inkOf(key)}
            shown={!hidden.has(key)}
            onToggle={() => onToggleLocal(key)}
            onSpotlight={onSpotlight}
            menu={ONLY}
            onMenu={() => onlyLocal(key)}
          />
        ))}
      </LayerGroup>

      {hasSchool ? (
        <LayerGroup title="School" ink="var(--accent-mint)">
          {SCHOOL_LAYERS.map(({ key, label }) => (
            <LayerRow
              key={key}
              id={key}
              name={label}
              ink={inkOf(key)}
              shown={!hidden.has(key)}
              locked
              onToggle={() => onToggleLocal(key)}
              onSpotlight={onSpotlight}
              menu={ONLY}
              onMenu={() => onlyLocal(key)}
            />
          ))}
          {schoolLinks.map((layer) => (
            <OutsideLayerRow
              key={layer.id}
              layer={{ ...layer, shown: !hidden.has(String(layer.id)) }}
              layers={layers}
              onSpotlight={onSpotlight}
              onToggle={() => onToggleLocal(String(layer.id))}
              onOnly={() => onlyLocal(String(layer.id))}
            />
          ))}
        </LayerGroup>
      ) : null}

      {accounts.map(([id, group]) => (
        <LayerGroup key={id} title={group.name} ink={group.ink} mark={group.provider === "microsoft" ? "outlook" : (group.provider as IconName)}>
          {group.layers.map((layer) => (
            <OutsideLayerRow key={layer.id} layer={layer} layers={layers} onSpotlight={onSpotlight} onOnly={() => onlyOwnLayer(layer)} />
          ))}
        </LayerGroup>
      ))}

      {linkLayers.length ? (
        <LayerGroup title="Calendar links" ink="var(--text-tertiary)" mark="link">
          {linkLayers.map((layer) => (
            <OutsideLayerRow key={layer.id} layer={layer} layers={layers} onSpotlight={onSpotlight} onOnly={() => onlyOwnLayer(layer)} />
          ))}
        </LayerGroup>
      ) : null}

      <div className="cal-side-foot">
        <AddCalendar layers={layers} state={state} />
        {somethingHidden ? (
          <button
            type="button"
            className="cal-show-all"
            onClick={() => {
              onShowAll();
              void layers.showAll({}).catch(() => toast.error("That didn't change. Try again."));
            }}
          >
            <Icon name="layers" size={14} />
            Show all
          </button>
        ) : null}
      </div>
    </nav>
  );
}

// ------------------------------------------------------------------ small month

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
  const weekdays = Array.from({ length: 7 }, (_, index) => new Intl.DateTimeFormat(undefined, { weekday: "narrow" }).format(addLocalDays(first, index)));
  return (
    <div className="cal-mini">
      <div className="cal-mini-head">
        <span className="cal-mini-title">{new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(anchor)}</span>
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
              aria-label={new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" }).format(date)}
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

function LayerRow({
  id,
  name,
  ink,
  shown,
  locked,
  issue,
  busy,
  onToggle,
  onSpotlight,
  menu,
  onMenu,
}: {
  id: string;
  name: string;
  ink: string;
  shown: boolean;
  locked?: boolean;
  issue?: ReactNode;
  busy?: boolean;
  onToggle: () => void;
  onSpotlight: (layer: string | null) => void;
  menu: readonly OverflowItem<string>[];
  onMenu: (key: string) => void;
}) {
  return (
    <li
      className="cal-layer"
      data-shown={shown || undefined}
      style={{ "--layer-ink": ink } as CSSProperties}
      onPointerEnter={() => shown && onSpotlight(id)}
      onPointerLeave={() => onSpotlight(null)}
    >
      <button type="button" className="cal-layer-toggle" role="switch" aria-checked={shown} onClick={onToggle} title={shown ? `Hide ${name}` : `Show ${name}`}>
        <span className="cal-layer-dot" data-busy={busy || undefined} aria-hidden />
        <span className="cal-layer-name">{name}</span>
        {locked ? <Icon name="locked" size={12} className="cal-layer-lock" label="Read only" /> : null}
      </button>
      {issue}
      <OverflowMenu label={`${name} options`} items={menu} onSelect={onMenu} size={24} triggerClassName="cal-layer-more" />
    </li>
  );
}

function OutsideLayerRow({
  layer,
  layers,
  onSpotlight,
  onOnly,
  onToggle,
}: {
  layer: CalendarLayer;
  layers: ReturnType<typeof useCalendarLayers>;
  onSpotlight: (layer: string | null) => void;
  onOnly: () => void;
  /** A school calendar is shared: hiding it is this person's own choice, kept on the device. */
  onToggle?: () => void;
}) {
  const provider = layer.connection?.provider;
  const openIn = provider === "google" ? "Open Google Calendar" : provider === "microsoft" ? "Open Outlook" : undefined;
  const run = (work: Promise<unknown>, failed = "That didn't change. Try again.") => void work.catch(() => toast.error(failed));
  const items: OverflowItem<string>[] = [
    ...(!layer.school
      ? [{ key: "colour", label: "Colour", icon: "theme" as IconName, items: PALETTE.map((colour) => ({ key: `colour:${colour}`, label: COLOUR_NAME[colour], checked: layer.colour === colour })) }]
      : []),
    { key: "only", label: "Only show this", icon: "target" },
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
              <Button size="sm" variant="primary" onClick={() => window.location.assign(connectHref(layer.connection!.provider as CloudProvider, hereForReturn(), { abilities: ["calendar", "tasks"], connectionId: String(layer.connection!.id) }))}>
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
    <LayerRow
      id={String(layer.id)}
      name={layer.name}
      ink={layerInk(layer.colour)}
      shown={layer.shown}
      locked={!layer.writable}
      busy={layer.state === "syncing"}
      issue={issue}
      onToggle={onToggle ?? (() => run(layers.setShown({ layerId: layer.id, shown: !layer.shown })))}
      onSpotlight={onSpotlight}
      menu={items}
      onMenu={(key) => {
        if (key.startsWith("colour:")) return run(layers.setColour({ layerId: layer.id, colour: key.slice(7) }));
        if (key === "only") return onOnly();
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
      <PopoverContent align="start" side="right" sideOffset={10} className="cal-feed">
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
    window.location.assign(connectHref(provider, hereForReturn(), { abilities: ["calendar", "tasks"], ...(connectionId ? { connectionId } : {}) }));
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
      <PopoverContent align="start" side="right" sideOffset={10} className="cal-add-sheet">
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
