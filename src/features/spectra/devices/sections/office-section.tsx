"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../../convex/_generated/api";
import {
  BRIDGE_OUTDATED, bridgeOnenoteNotebooks, openBridgeFile, openBridgeNotebook, openBridgeOfficeRecent,
  selectBridgeNotebook, type BridgeNotebook, type BridgeOfficeRecent,
} from "../../bridge/client";
import { humanizePublicFailure } from "../../bridge/humanize";
import { useAuthedArgs } from "../../data/use-authed-args";
import { spectraBus } from "../../events";
import { useHub } from "../hub-context";
import { useOfficeRecents } from "../use-office-recents";
import { shortWhen } from "./queue-ui";

type App = "word" | "powerpoint" | "excel";
const APPS: Array<{ id: App; name: string; icon: IconName; kind: string }> = [
  { id: "word", name: "Word", icon: "document", kind: "Word" },
  { id: "powerpoint", name: "PowerPoint", icon: "slides", kind: "PowerPoint" },
  { id: "excel", name: "Excel", icon: "sheet", kind: "Excel" },
];
const SHOWN = 8;

/*
 * Office (PLAN.md): what was opened lately in Word, PowerPoint, Excel and
 * OneNote on this computer, one shelf each, so the file someone was just
 * working on is one press from Spectra. The list is read from this
 * computer's Bridge and never leaves it.
 */
export function OfficeSection() {
  const hub = useHub();
  const live = Boolean(hub.here?.live);
  const recents = useOfficeRecents(live);
  const synced = recents.files.filter((file) => file.grantId && file.grantId !== "pending");
  const found = useQuery(
    api.bridge.syncedNodes,
    useAuthedArgs(synced.length ? { items: synced.map((file) => ({ grantId: file.grantId!, relativePath: file.relativePath ?? file.name })) } : "skip", "account"),
  );
  const nodes = useMemo(() => {
    const map = new Map<string, string>();
    found?.forEach((node) => {
      if (node) map.set(`${node.grantId}:${node.relativePath}`, node.nodeId);
    });
    return map;
  }, [found]);

  if (!live)
    return (
      <div className="hub-empty">
        <Icon name="document" size={22} />
        <p className="hub-empty-title">Your Office files show up here</p>
        <p className="hub-empty-about">Open Spectra on the computer where you use Word, PowerPoint, Excel or OneNote, and connect it from Overview.</p>
        <Button variant="primary" size="sm" onClick={() => hub.go("overview")}>
          Go to Overview
        </Button>
      </div>
    );

  return (
    <div className="hub-office">
      <p className="hub-office-lede">
        Opened lately on {hub.here?.name ?? "this computer"}. Add one and it stays in step with Spectra: edit it in either and the other follows.
      </p>
      {recents.state === "outdated" ? (
        <p className="hub-notice-inline">
          <Icon name="info" size={15} />
          Update Spectra for desktop to see recent Word, PowerPoint and Excel files here. OneNote works already.
        </p>
      ) : null}
      <div className="hub-shelves">
        {APPS.map((app) => {
          const appFiles = recents.files.filter((file) => file.app === app.id);
          const open = appFiles.filter((file) => file.open);
          const recent = appFiles.filter((file) => !file.open).slice(0, Math.max(0, SHOWN - open.length));
          const renderFile = (file: BridgeOfficeRecent) => (
            <OfficeRow key={file.handle} file={file} appName={app.name} adding={recents.adding.has(file.handle)} nodeId={file.grantId ? nodes.get(`${file.grantId}:${file.relativePath ?? file.name}`) : undefined} onAdd={() => recents.add(file)} />
          );
          return (
            <section key={app.id} className="hub-shelf" data-app={app.id} aria-labelledby={`hub-shelf-${app.id}`}>
              <header className="hub-shelf-head">
                <span className="hub-shelf-mark" aria-hidden>
                  <Icon name={app.icon} size={18} />
                </span>
                <h2 id={`hub-shelf-${app.id}`}>{app.name}</h2>
                {recents.state === "loading" ? <Icon name="syncing" size={14} animate /> : null}
              </header>
              <div className="hub-shelf-files">
                {open.length ? <CurrentlyOpen app={app.id}>{open.map(renderFile)}</CurrentlyOpen> : null}
                {recent.length || !open.length ? (
                  <ol className="hub-shelf-list">
                    {recent.length ? recent.map(renderFile) : (
                      <li className="hub-lane-empty">
                        {recents.state === "loading" || recents.state === "idle" ? "Looking…" : recents.state === "failed" ? "Couldn't read the list." : recents.state === "outdated" ? "Needs an update" : `No ${app.name} files opened lately`}
                      </li>
                    )}
                  </ol>
                ) : null}
              </div>
              <button type="button" className="hub-shelf-more" disabled={hub.busy === "add_files"} onClick={() => void hub.act({ action: "add_files" })}>
                <Icon name="add" size={14} />
                Other {app.kind} files
              </button>
            </section>
          );
        })}
        <OnenoteShelf available={Boolean(hub.here?.onenote?.available)} />
      </div>
    </div>
  );
}

function CurrentlyOpen({ app, children }: { app: App | "onenote"; children: ReactNode }) {
  return (
    <section className="hub-shelf-current" aria-labelledby={`hub-shelf-open-${app}`}>
      <h3 id={`hub-shelf-open-${app}`}>Currently open</h3>
      <ol className="hub-shelf-list">{children}</ol>
    </section>
  );
}

function OfficeRow({ file, appName, adding, nodeId, onAdd }: { file: BridgeOfficeRecent; appName: string; adding: boolean; nodeId?: string; onAdd: () => Promise<string | null> }) {
  const hub = useHub();
  const [failed, setFailed] = useState(false);
  const inSpectra = Boolean(file.grantId);
  return (
    <li className="hub-shelf-row" data-in={inSpectra || undefined} data-adding={adding || undefined}>
      <span className="min-w-0 flex-1">
        <span className="hub-shelf-title">
          {file.open ? <span className="hub-open-dot" aria-hidden /> : null}
          <span className="hub-shelf-name" title={file.name}>{file.name}</span>
        </span>
        <span className="hub-shelf-meta">
          {[file.place || null, file.openedAt ? shortWhen(file.openedAt, hub.now) : null, !file.local ? "Only online" : null].filter(Boolean).join(", ")}
        </span>
      </span>
      <span className="hub-shelf-actions">
        <OfficeOpenButton appName={appName} onOpen={async () => {
          try {
            await openBridgeOfficeRecent(file.handle);
          } catch (error) {
            if (!(error instanceof Error) || error.message !== BRIDGE_OUTDATED || !file.local || !file.grantId || file.grantId === "pending") throw error;
            await openBridgeFile({ grantId: file.grantId, relativePath: file.relativePath ?? file.name });
          }
        }} />
        {nodeId ? (
          <Link href={`/library?nodeId=${nodeId}`} className="hub-shelf-in">
            <Icon name="done" size={14} />
            In Spectra
          </Link>
        ) : inSpectra ? (
          <span className="hub-shelf-in">
            <Icon name={file.grantId === "pending" ? "syncing" : "done"} size={14} animate={file.grantId === "pending"} />
            {file.grantId === "pending" ? "Adding" : "Syncing"}
          </span>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="hub-action-xs"
            disabled={adding || !file.local}
            title={!file.local ? "This one is only in OneDrive. Open it once in Office to keep a copy on this computer." : undefined}
            onClick={async () => {
              setFailed(false);
              try {
                await onAdd();
                hub.notify(`${file.name} syncs with Spectra now.`);
              } catch (error) {
                setFailed(true);
                hub.notify(humanizePublicFailure(error));
              }
            }}
          >
            {adding ? <Icon name="syncing" size={13} animate /> : <Icon name="add" size={13} />}
            {failed ? "Try again" : "Add"}
          </Button>
        )}
      </span>
    </li>
  );
}

function OfficeOpenButton({ appName, onOpen }: { appName: string; onOpen: () => Promise<void> }) {
  const hub = useHub();
  const [opening, setOpening] = useState(false);
  const label = `Open in ${appName}`;
  return (
    <Button variant="ghost" size="sm" className="hub-action-xs" title={label} aria-label={label} disabled={opening}
      onClick={async () => {
        setOpening(true);
        try {
          await onOpen();
        } catch (error) {
          hub.notify(humanizePublicFailure(error));
        } finally {
          setOpening(false);
        }
      }}>
      <Icon name={opening ? "syncing" : "external"} size={14} animate={opening} />
      Open
    </Button>
  );
}

type Listing = { state: "loading" } | { state: "closed" } | { state: "open"; notebooks: BridgeNotebook[] } | { state: "failed"; message: string };

function OnenoteShelf({ available }: { available: boolean }) {
  const hub = useHub();
  const [listing, setListing] = useState<Listing>({ state: "loading" });
  const [working, setWorking] = useState<string | null>(null);
  const load = useCallback(async (start: boolean) => {
    setListing((current) => (current.state === "open" ? current : { state: "loading" }));
    try {
      const { running, notebooks } = await bridgeOnenoteNotebooks(start);
      setListing(running ? { state: "open", notebooks } : { state: "closed" });
    } catch (error) {
      setListing({ state: "failed", message: humanizePublicFailure(error) });
    }
  }, []);
  useEffect(() => {
    if (!available) return;
    // Never opens OneNote on its own: that waits for a press.
    const refresh = () => void load(false);
    const timer = window.setTimeout(refresh, 0);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [available, load]);

  return (
    <section className="hub-shelf" data-app="onenote" aria-labelledby="hub-shelf-onenote">
      <header className="hub-shelf-head">
        <span className="hub-shelf-mark" aria-hidden>
          <Icon name="notebook" size={18} />
        </span>
        <h2 id="hub-shelf-onenote">OneNote</h2>
        {listing.state === "loading" && available ? <Icon name="syncing" size={14} animate /> : null}
      </header>
      <div className="hub-shelf-files">
        {available && listing.state === "open" && listing.notebooks.length ? (
          <CurrentlyOpen app="onenote">
            {listing.notebooks.map((notebook) => (
              <li key={notebook.id} className="hub-shelf-row" data-in={notebook.synced || undefined}>
                <span className="min-w-0 flex-1">
                  <span className="hub-shelf-name">{notebook.name}</span>
                  <span className="hub-shelf-meta">{notebook.cloud ? "In OneDrive" : "On this computer"}</span>
                </span>
                <span className="hub-shelf-actions">
                  <OfficeOpenButton appName="OneNote" onOpen={() => openBridgeNotebook(notebook.id)} />
                  {notebook.synced ? (
                    <span className="hub-shelf-in">
                      <Icon name="done" size={14} />
                      In Spectra
                    </span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="hub-action-xs"
                      disabled={working !== null}
                      onClick={async () => {
                        setWorking(notebook.id);
                        try {
                          await selectBridgeNotebook(notebook.id);
                          spectraBus.emit("devices.changed", {});
                          hub.notify(`${notebook.name} syncs with Spectra now.`);
                          await load(false);
                        } catch (error) {
                          hub.notify(humanizePublicFailure(error));
                        } finally {
                          setWorking(null);
                        }
                      }}
                    >
                      {working === notebook.id ? <Icon name="syncing" size={13} animate /> : <Icon name="add" size={13} />}
                      Add
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </CurrentlyOpen>
        ) : (
          <ol className="hub-shelf-list">
            {!available ? <li className="hub-lane-empty">OneNote isn&apos;t on this computer.</li> : null}
            {available && listing.state === "closed" ? (
              <li className="hub-shelf-ask">
                <span>Open OneNote to see your notebooks.</span>
                <Button variant="ghost" size="sm" className="hub-action-xs" onClick={() => void load(true)}>
                  Open OneNote
                </Button>
              </li>
            ) : null}
            {available && listing.state === "failed" ? <li className="hub-lane-empty">{listing.message}</li> : null}
            {available && listing.state === "open" ? <li className="hub-lane-empty">No notebooks open in OneNote</li> : null}
          </ol>
        )}
      </div>
    </section>
  );
}
