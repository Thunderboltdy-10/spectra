"use client";

import { StudioNote } from "../../components/studio-note";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { NETWORK_PERMISSION_FIX } from "../../bridge/network-permission";
import { bridgeReachabilityCopy, bridgeRemovedHere } from "../../bridge/client";
import { BridgeBand, type BandArrival, type BandComputer, type PipeState } from "../bridge-band";
import { BridgeInstallSteps, IntelMacLink } from "../bridge-install-steps";
import { DeviceCard } from "../device-card";
import { timeAgo, type DeviceView } from "../devices-model";
import { useHub } from "../hub-context";
import { deviceFlows, deviceItems, deviceKey, visibleDone, type DeviceFlow, type QueueItem } from "../hub-model";
import { PairingPanel, THIS_COMPUTER_LIFE_KEY } from "../pairing-panel";
import { useOfficeRecents } from "../use-office-recents";
import { useRouter } from "next/navigation";
import { actionHref, useNeedsYou, type NeedsYouItem } from "../../sync/needs-you";
import { inkStyle, QueueButtons, QueueGlyph, shortWhen } from "./queue-ui";

const NO_FLOW: DeviceFlow = { up: 0, down: 0, waiting: 0, stuck: 0, moving: false };
const RECENT_OPEN_KEY = "spectra.devices.recentOpen";
const NEEDS_SHOWN = 3;

/*
 * Overview (PLAN.md): the computers and Spectra drawn as a bridge with what
 * is moving on it, what needs a person as a few cards with the button that
 * fixes each, the computers' cards, and the recent activity folded to a line.
 */
export function OverviewSection({ permission, bridgeMissing }: { permission: string; bridgeMissing: boolean }) {
  const hub = useHub();
  const { model, here, queue, summary, now } = hub;
  const flows = useMemo(() => deviceFlows(model, queue), [model, queue]);
  const items = useMemo(() => deviceItems(model, queue), [model, queue]);
  const leftOut = useMemo(
    () => new Map((hub.local.status?.mounts ?? []).flatMap((mount) => (mount.notIncluded?.length ? [[mount.id, mount.notIncluded] as const] : []))),
    [hub.local.status],
  );
  const devices = useMemo(() => [...(here ? [here] : []), ...model.others], [here, model.others]);
  // Needs you across Spectra (clashes, stopped writes, lost access), less what this hub already shows for a file.
  const needsYou = useNeedsYou(NEEDS_SHOWN);
  const entries = useMemo(() => withoutHubDuplicates(needsYou?.entries ?? [], queue.needs), [needsYou, queue.needs]);

  const computers: BandComputer[] = devices.map((device) => {
    const key = deviceKey(device);
    const flow = flows.get(key) ?? NO_FLOW;
    return {
      key,
      name: device.name,
      sub: deviceLine(device, now),
      tone: device.tone,
      pipe: pipeState(device, flow, hub.online),
      flow,
      items: items.get(key),
      linked: device.folders.length > 0,
      canAdd: device.isThisComputer && device.live,
    };
  });
  if (!here)
    computers.unshift({
      key: "this",
      name: "This computer",
      sub: hub.connecting ? "Connecting" : "Not set up yet",
      tone: "offline",
      pipe: "setup",
      flow: NO_FLOW,
      linked: false,
    });

  // What just arrived on this computer, marked where it landed.
  const arrivals: BandArrival[] = useMemo(
    () =>
      queue.done
        .filter((item) => item.way === "up" || item.way === "down")
        .slice(0, 8)
        .map((item) => ({ id: item.id, key: "this", way: item.way as "up" | "down" })),
    [queue.done],
  );

  const scrollToComputer = (key: string) => {
    const card = document.querySelector<HTMLElement>(`[data-device-key="${CSS.escape(key)}"]`);
    card?.scrollIntoView({ behavior: "smooth", block: "start" });
    card?.animate?.([{ boxShadow: "0 0 0 3px var(--accent-cyan)" }, { boxShadow: "0 0 0 0 transparent" }], { duration: 1200, easing: "ease-out" });
  };

  const setupStep = here ? 3 : hub.connecting ? 2 : hub.local.reachability === "running" ? 2 : bridgeMissing ? 0 : 1;
  const folderCount = devices.reduce((sum, device) => sum + device.folders.length, 0);
  const facts = devices.length
    ? [
        devices.length === 1 ? "1 computer" : `${devices.length} computers`,
        folderCount === 1 ? "1 folder or file" : `${folderCount} folders and files`,
        queue.today.up + queue.today.down ? `${queue.today.up + queue.today.down} synced today` : null,
      ]
        .filter(Boolean)
        .join(", ")
    : undefined;

  return (
    <div className="hub-overview">
      <BridgeBand
        computers={computers}
        summary={summary}
        needs={queue.needs.length}
        facts={here ? facts : undefined}
        arrivals={arrivals}
        onReview={() => hub.go("activity", { filter: "needs" })}
        onComputer={scrollToComputer}
        onPipe={() => hub.go("activity")}
        setupStep={setupStep}
      >
        {!here ? <SetUp permission={permission} bridgeMissing={bridgeMissing} /> : null}
      </BridgeBand>

      {permission === "denied" && hub.local.reachability !== "connected" ? (
        <StudioNote artifactId="devices" identity="network-denied" role="alert" tone="danger" wide keep="visit">
          <strong>Your browser is blocking Spectra from reaching Spectra for desktop.</strong> {NETWORK_PERMISSION_FIX}
        </StudioNote>
      ) : null}
      <PairingPanel state={hub.pairing} onCancel={hub.cancelPairing} onRetry={hub.connect} />

      <NeedsYou items={queue.needs} entries={entries} />

      {devices.length ? (
        <section aria-labelledby="hub-computers" className="hub-computers">
          <h2 id="hub-computers" className="hub-heading">
            Your computers
          </h2>
          <div className="hub-computer-grid" data-single={devices.length === 1 || undefined}>
            {devices.map((device) => (
              <DeviceCard
                key={device.id ?? "this-computer"}
                device={device}
                now={now}
                busy={hub.busy}
                fresh={device.isThisComputer && hub.justPaired}
                lifeKey={device.isThisComputer ? THIS_COMPUTER_LIFE_KEY : `device:${device.id}`}
                onAction={(request) => void hub.act(request)}
                choose={hub.chooseThisMac && (device.sealed || (device.platformLabel === "Mac" && !here)) ? () => hub.chooseThisMac!(device.sealed ? null : device.id) : undefined}
                onReconnect={device.isThisComputer && !hub.connecting && hub.isAuthenticated ? hub.reconnect : undefined}
                downloadUrl={hub.local.reachability === "not-running" || device.updateRequired || hub.updateMessage ? hub.downloadUrl : null}
                backlog={hub.backlog}
                latestVersion={hub.latestVersion}
                updateMessage={device.isThisComputer ? hub.updateMessage : undefined}
                onCloseUpdate={hub.closeUpdateMessage}
                places={hub.places}
                leftOut={device.isThisComputer ? leftOut : undefined}
              />
            ))}
          </div>
        </section>
      ) : null}

      {here?.live ? <RecentActivity /> : null}
      {here?.live ? <Suggestions /> : null}
    </div>
  );
}

function deviceLine(device: DeviceView, now: number) {
  if (device.sealed) return device.online ? "This computer" : "This computer, off";
  if (device.isThisComputer) return device.live ? `This computer, ${device.label.toLocaleLowerCase()}` : "This computer, not connected";
  if (!device.online && device.lastSeenAt) return `Off, on ${timeAgo(device.lastSeenAt, now)}`;
  return device.label;
}

function pipeState(device: DeviceView, flow: DeviceFlow, online: boolean): PipeState {
  if (!online) return "offline";
  if (device.isThisComputer && !device.sealed ? !device.live : !device.online) return "offline";
  if (device.paused) return "paused";
  if (flow.stuck || device.tone === "attention") return "problem";
  if (flow.moving) return "flow";
  return "idle";
}

/*
 * Not set up: the band is a bridge being built, and under it the three steps
 * in order, each ticking itself off as it happens.
 */
function SetUp({ permission, bridgeMissing }: { permission: string; bridgeMissing: boolean }) {
  const hub = useHub();
  const { local, platform, downloadUrl, desktop, isAuthenticated, connecting } = hub;
  const removedHere = bridgeRemovedHere();
  const running = local.reachability === "running" || local.discovery.kind === "running";
  const likelyHere =
    platform !== "other" && bridgeMissing
      ? hub.model.others.find((device) => device.online && device.platformLabel === (platform === "macos" ? "Mac" : "Windows"))
      : undefined;
  if (!isAuthenticated)
    return (
      <div className="hub-setup">
        <p className="hub-setup-lede">Sign in to connect this computer.</p>
      </div>
    );
  if (connecting) return null;
  const disconnected = local.discovery.kind === "running" && local.discovery.health.disconnectedHere;
  if (disconnected || (removedHere && local.discovery.kind === "running"))
    return (
      <div className="hub-setup" data-step="again">
        <p className="hub-setup-lede">
          {disconnected
            ? "This computer was disconnected. Spectra for desktop is still running here; connect it again to use its files."
            : "You removed this computer. Spectra for desktop is still running here; connect it again to use its files."}
        </p>
        <Button variant="primary" size="sm" onClick={hub.connect}>
          {removedHere ? "Pair again" : "Connect this computer"}
        </Button>
      </div>
    );
  if (hub.sealed && downloadUrl)
    return (
      <div className="hub-setup" data-step="sealed">
        <p className="hub-setup-lede">
          Safari can&apos;t reach apps on this Mac. Connect it in Spectra&apos;s own app or in Chrome; everything it syncs shows here too.
          {hub.chooseThisMac ? " If this Mac is one of the computers below, say so on its card." : null}
        </p>
        <Button asChild variant="primary" size="sm">
          <a href={downloadUrl} rel="noopener">
            <Icon name="download" size={16} />
            Download for Mac
          </a>
        </Button>
        <IntelMacLink href={downloadUrl} platform={platform} />
      </div>
    );
  if (desktop || !bridgeMissing || !downloadUrl)
    return (
      <div className="hub-setup" data-step="connect">
        <p className="hub-setup-lede">{running ? "Spectra for desktop is running here. Connect it to use this computer's files." : bridgeReachabilityCopy(local.reachability).detail}</p>
        <Button variant="primary" size="sm" onClick={hub.connect}>
          {removedHere ? "Pair again" : "Connect this computer"}
        </Button>
      </div>
    );
  return (
    <div className="hub-setup" data-step="download">
      <div className="hub-setup-head">
        <p className="hub-setup-title">Use the files on this computer in Spectra.</p>
        <p className="hub-setup-lede">Edit them here or in Word: both stay the same, and it works offline.</p>
      </div>
      {likelyHere ? (
        <p className="device-problem-hint" data-likely-here>
          {likelyHere.name} is connected to Spectra. If that&apos;s this computer, this browser can&apos;t reach its Bridge:{" "}
          {permission === "denied" ? NETWORK_PERMISSION_FIX : "allow Spectra to reach apps on this device when the browser asks, then try again."}
        </p>
      ) : null}
      <BridgeInstallSteps platform={platform} />
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant={likelyHere ? "ghost" : "primary"} size="sm">
          <a href={downloadUrl} rel="noopener" onClick={hub.connect}>
            <Icon name="download" size={16} />
            Download for {platform === "macos" ? "Mac" : "Windows"}
          </a>
        </Button>
        <Button variant={likelyHere ? "primary" : "ghost"} size="sm" onClick={hub.reconnect}>
          {likelyHere ? "Try again" : "I already have it"}
        </Button>
        <IntelMacLink href={downloadUrl} platform={platform} />
      </div>
    </div>
  );
}

/*
 * What needs a person, at most three, each one sentence and the button that
 * fixes it. A card answered folds away with a tick.
 */
function NeedsYou({ items, entries }: { items: QueueItem[]; entries: NeedsYouItem[] }) {
  const hub = useHub();
  const router = useRouter();
  const [resolved, setResolved] = useState<ReadonlySet<string>>(new Set());
  // A card answered stays a moment after the queue lets it go, to fold away.
  const [leaving, setLeaving] = useState<QueueItem[]>([]);
  const previous = useRef(items);
  useEffect(() => {
    const gone = previous.current.filter((old) => resolved.has(old.id) && !items.some((item) => item.id === old.id));
    previous.current = items;
    if (!gone.length) return;
    setLeaving((current) => [...current, ...gone]);
    const timer = window.setTimeout(() => setLeaving((current) => current.filter((item) => !gone.includes(item))), 900);
    return () => window.clearTimeout(timer);
  }, [items, resolved]);
  const open = items.filter((item) => !resolved.has(item.id));
  const shown = [...items.slice(0, NEEDS_SHOWN), ...leaving.filter((item) => !items.some((current) => current.id === item.id))];
  const shownEntries = entries.slice(0, Math.max(0, NEEDS_SHOWN - shown.length));
  const total = open.length + entries.length;
  if (!shown.length && !shownEntries.length) return null;
  return (
    <section aria-labelledby="hub-needs" className="hub-needs">
      <div className="hub-needs-head">
        <h2 id="hub-needs" className="hub-heading">
          Needs you
        </h2>
        {total > NEEDS_SHOWN ? (
          <button type="button" className="hub-link" onClick={() => hub.go("activity", { filter: "needs" })}>
            See all {total}
          </button>
        ) : null}
      </div>
      <ul className="hub-needs-list">
        {shown.map((item) => (
          <li key={item.id} className="hub-need" data-way={item.way} data-resolved={resolved.has(item.id) || undefined} style={inkStyle(item)}>
            <div className="hub-need-inner">
              <QueueGlyph item={item} size={18} />
              <div className="min-w-0 flex-1">
                <p className="hub-need-title">
                  <span className="hub-need-name">{item.title}</span>
                  <span className="hub-need-reason">{item.reason}</span>
                </p>
                {item.detail ? <p className="hub-need-detail">{item.detail}</p> : null}
              </div>
              <QueueButtons item={item} onDone={() => setResolved((current) => new Set(current).add(item.id))} />
              <span aria-hidden className="hub-need-tick">
                <Icon name="check" size={18} />
              </span>
            </div>
          </li>
        ))}
        {shownEntries.map((entry) => (
          <li key={entry.id} className="hub-need" data-needs-you={entry.kind}>
            <div className="hub-need-inner">
              <Icon name="needsYou" size={18} accent="var(--warning)" />
              <div className="min-w-0 flex-1">
                <p className="hub-need-title">
                  <span className="hub-need-name">{entry.title}</span>
                </p>
                {entry.detail ? <p className="hub-need-detail">{entry.detail}</p> : null}
              </div>
              <span className="hub-actions">
                {entry.actions.map((action, index) => (
                  <Button key={action.label} variant={index === 0 ? "primary" : "ghost"} size="sm" onClick={() => router.push(actionHref(action, entry))}>
                    {action.label}
                  </Button>
                ))}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A clash this hub already shows for a file on a computer appears once, as the hub's card. */
export function withoutHubDuplicates(entries: readonly NeedsYouItem[], needs: readonly QueueItem[]) {
  const names = new Set(needs.map((item) => item.title));
  return entries.filter((entry) => {
    if (entry.kind !== "clash") return true;
    const quoted = /^"([^"]+)"/.exec(entry.title)?.[1];
    return !quoted || !names.has(quoted);
  });
}

/*
 * Recent activity, folded to one line by default: the live thing with a
 * turning glyph, or the last thing done, and today's counts. Opened, the last
 * few things done, one line each.
 */
function RecentActivity() {
  const hub = useHub();
  const { queue, now } = hub;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    try {
      setOpen(window.localStorage.getItem(RECENT_OPEN_KEY) === "1");
    } catch {
      // A blocked storage keeps it folded.
    }
  }, []);
  const toggle = () => {
    setOpen((current) => {
      try {
        window.localStorage.setItem(RECENT_OPEN_KEY, current ? "0" : "1");
      } catch {
        // Remembering is a convenience.
      }
      return !current;
    });
  };
  const done = visibleDone(queue, hub.here?.syncLog ?? [], false);
  const live = queue.now[0];
  const latest = live ?? done[0];
  const body = useRef<HTMLDivElement>(null);
  return (
    <section className="hub-recent" data-open={open || undefined} aria-label="Recent activity">
      <button type="button" className="hub-recent-line" aria-expanded={open} onClick={toggle}>
        {latest ? <QueueGlyph item={latest} /> : <Icon name="done" size={14} />}
        <span className="hub-recent-what">
          {latest ? (
            <>
              <span className="hub-recent-name">{latest.title}</span> <span className="hub-recent-words">{latest.reason.toLocaleLowerCase()}</span>
              {!live && latest.at ? <span className="hub-recent-when">, {timeAgo(latest.at, now)}</span> : null}
            </>
          ) : (
            "Nothing synced yet today"
          )}
        </span>
        <span className="hub-recent-counts" aria-label={`${queue.today.up} sent to Spectra and ${queue.today.down} saved here today`}>
          <span data-way="up">
            <Icon name="arrowUp" size={12} />
            {queue.today.up}
          </span>
          <span data-way="down">
            <Icon name="arrowDown" size={12} />
            {queue.today.down}
          </span>
          {queue.needs.length ? (
            <span data-way="stuck">
              <Icon name="problem" size={12} />
              {queue.needs.length}
            </span>
          ) : null}
        </span>
        <Icon name="chevronDown" size={14} className="hub-recent-chevron" />
      </button>
      <div className="hub-fold" ref={body}>
        <div className="hub-fold-inner">
          <ol className="hub-recent-list">
            {done.slice(0, 5).map((item) => (
              <li key={item.id} className="hub-recent-row" style={inkStyle(item)}>
                <QueueGlyph item={item} size={13} />
                <span className="hub-recent-name">{item.title}</span>
                <span className="hub-recent-words">{item.reason}</span>
                {item.repeats ? <span className="hub-recent-repeats">×{item.repeats + 1}</span> : null}
                <time className="hub-recent-when" dateTime={item.at ? new Date(item.at).toISOString() : undefined}>
                  {item.at ? shortWhen(item.at, now) : ""}
                </time>
              </li>
            ))}
            {!done.length ? <li className="hub-recent-row text-[var(--text-tertiary)]">Nothing yet.</li> : null}
          </ol>
          <button type="button" className="hub-link" onClick={() => hub.go("activity")}>
            See all activity
          </button>
        </div>
      </div>
    </section>
  );
}

/*
 * Suggestions, only when there are any: Office files opened lately that are
 * not in Spectra yet, and synced things not in any workspace.
 */
function Suggestions() {
  const hub = useHub();
  const office = useOfficeRecents(Boolean(hub.here?.live));
  const fresh = office.files.filter((file) => !file.grantId && file.local).slice(0, 6);
  const unsorted = (hub.cloud?.places ?? []).filter((place) => !place.workspace).length;
  if (!fresh.length && !unsorted) return null;
  return (
    <section className="hub-suggest" aria-label="Suggestions">
      {fresh.length ? (
        <div className="hub-suggest-row">
          <span className="hub-suggest-label">Opened lately, not in Spectra yet</span>
          <ul className="hub-suggest-chips">
            {fresh.map((file) => (
              <li key={file.handle}>
                <button
                  type="button"
                  className="hub-chip"
                  data-app={file.app}
                  disabled={office.adding.has(file.handle)}
                  onClick={() =>
                    void office
                      .add(file)
                      .then(() => hub.notify(`Adding ${file.name}. It's in General once it syncs.`))
                      .catch((error: unknown) => hub.notify(error instanceof Error ? error.message : "Couldn't add it. Try again."))
                  }
                  title={`Add ${file.name} to Spectra`}
                >
                  <Icon name={file.app} size={14} />
                  <span className="min-w-0 truncate">{file.name}</span>
                  <Icon name={office.adding.has(file.handle) ? "syncing" : "add"} size={14} animate={office.adding.has(file.handle)} />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="hub-link" onClick={() => hub.go("office")}>
            More in Office
          </button>
        </div>
      ) : null}
      {unsorted ? (
        <div className="hub-suggest-row">
          <span className="hub-suggest-label" style={{ "--folder-ink": "var(--warning)" } as CSSProperties}>
            <Icon name="inbox" size={14} /> {unsorted === 1 ? "1 synced item isn't in a workspace yet." : `${unsorted} synced items aren't in a workspace yet.`}
          </span>
          <Button variant="ghost" size="sm" onClick={() => hub.go("files", { group: "workspace" })}>
            Sort them
          </Button>
        </div>
      ) : null}
    </section>
  );
}

