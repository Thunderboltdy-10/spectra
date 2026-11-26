"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Tooltip } from "@/components/ui/tooltip";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../../convex/_generated/api";
import {
  BRIDGE_OUTDATED, bridgeOnenoteNotebooks, openBridgeFile, openBridgeNotebook, openBridgeOfficeRecent,
  type BridgeNotebook, type BridgeOfficeRecent,
} from "../../bridge/client";
import { humanizePublicFailure } from "../../bridge/humanize";
import { StudioNote } from "../../components/studio-note";
import { useAuthedArgs } from "../../data/use-authed-args";
import { spectraBus } from "../../events";
import { useHub } from "../hub-context";
import { startOfDay } from "../hub-model";
import { officeFileAt, useOfficeRecents, type OfficeRecents } from "../use-office-recents";
import { shortWhen } from "./queue-ui";

type App = "word" | "powerpoint" | "excel" | "onenote";
const APPS: Array<{ id: App; name: string; icon: IconName }> = [
  { id: "word", name: "Word", icon: "word" },
  { id: "powerpoint", name: "PowerPoint", icon: "powerpoint" },
  { id: "excel", name: "Excel", icon: "excel" },
  { id: "onenote", name: "OneNote", icon: "onenote" },
];
const APP_NAME = new Map(APPS.map((app) => [app.id, app.name]));
/** How many lie on the desk, and how many rows the list starts with. */
const ON_DESK = 6;
const PAGE = 30;

/*
 * Office (PLAN.md): the files of Word, PowerPoint, Excel and OneNote on this
 * computer, newest first, whatever app they belong to. The last few lie on a
 * desk as the paper they are; the rest are one list by day. The list is read
 * from this computer's Bridge and never leaves it.
 */
export function OfficeSection() {
  const hub = useHub();
  const live = Boolean(hub.here?.live);
  const recents = useOfficeRecents(live);
  const notebooks = useNotebooks(live && Boolean(hub.here?.onenote?.available));
  const [app, setApp] = useState<App | null>(null);
  const [shown, setShown] = useState(PAGE);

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
  const nodeOf = (file: BridgeOfficeRecent) => (file.grantId ? nodes.get(`${file.grantId}:${file.relativePath ?? file.name}`) : undefined);

  const files = useMemo(
    () =>
      recents.files
        .filter((file) => !app || file.app === app)
        .sort((a, b) => Number(b.open) - Number(a.open) || officeFileAt(b) - officeFileAt(a)),
    [app, recents.files],
  );
  const desk = files.slice(0, ON_DESK);
  const rest = files.slice(ON_DESK);
  const days = useMemo(() => byDay(rest.slice(0, shown), hub.now), [hub.now, rest, shown]);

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

  const apps = APPS.filter((entry) => entry.id !== "onenote" || hub.here?.onenote?.available);
  const looking = recents.state === "loading" || recents.state === "idle";
  return (
    <div className="hub-office">
      <div className="office-bar">
        <div className="office-apps" role="radiogroup" aria-label="Show">
          <button type="button" role="radio" aria-checked={app === null} className="office-app" onClick={() => setApp(null)}>
            All
          </button>
          {apps.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="radio"
              aria-checked={app === entry.id}
              className="office-app"
              onClick={() => {
                setApp(entry.id);
                setShown(PAGE);
              }}
            >
              <Icon name={entry.icon} size={17} />
              {entry.name}
            </button>
          ))}
        </div>
        {recents.searching ? (
          <p className="office-searching" role="status">
            <Icon name="syncing" size={13} animate />
            Looking for older files
          </p>
        ) : null}
      </div>

      {recents.state === "outdated" && app !== "onenote" ? (
        <StudioNote artifactId="devices" identity="office-outdated" keep="visit">
          Update Spectra for desktop to see recent Word, PowerPoint and Excel files here. OneNote works already.
        </StudioNote>
      ) : null}

      {app === "onenote" ? (
        <Notebooks notebooks={notebooks} />
      ) : (
        <>
          {desk.length ? (
            <ul className="office-desk" aria-label="Opened last">
              {desk.map((file) => (
                <Sheet key={file.handle} file={file} adding={recents.adding.has(file.handle)} nodeId={nodeOf(file)} onAdd={() => recents.add(file)} />
              ))}
            </ul>
          ) : (
            <p className="office-none">
              {looking
                ? "Looking for your files…"
                : recents.state === "failed"
                  ? "Couldn't read this computer's files."
                  : recents.state === "outdated"
                    ? null
                    : `No ${app ? `${APP_NAME.get(app)} ` : "Word, PowerPoint or Excel "}files found on this computer.`}
              {recents.state === "failed" ? (
                <>
                  {" "}
                  <button type="button" className="notebooks-inline" onClick={recents.reload}>
                    Try again
                  </button>
                </>
              ) : null}
            </p>
          )}
          {app === null && hub.here?.onenote?.available ? <Notebooks notebooks={notebooks} title /> : null}
          {days.map((day) => (
            <section key={day.label} className="office-day" aria-label={day.label}>
              <h2 className="office-day-label">{day.label}</h2>
              <ol>
                {day.files.map((file) => (
                  <FileRow key={file.handle} file={file} adding={recents.adding.has(file.handle)} nodeId={nodeOf(file)} onAdd={() => recents.add(file)} />
                ))}
              </ol>
            </section>
          ))}
          {rest.length > shown ? (
            <Button variant="ghost" size="sm" className="self-start" onClick={() => setShown(shown + PAGE)}>
              Show more
            </Button>
          ) : null}
        </>
      )}
      <p className="office-foot">
        This list is read on {hub.here?.name ?? "this computer"} and stays there. A file goes to Spectra when you add it.{" "}
        <button type="button" className="notebooks-inline" disabled={hub.busy === "add_files"} onClick={() => void hub.act({ action: "add_files" })}>
          Add another file
        </button>
      </p>
    </div>
  );
}

/** Newest first, said the way a person would: today, yesterday, this week, then by month. */
function byDay(files: BridgeOfficeRecent[], now: number) {
  const today = startOfDay(now);
  const label = (at: number) => {
    if (!at) return "Earlier";
    if (at >= today) return "Today";
    if (at >= today - 86_400_000) return "Yesterday";
    if (at >= today - 6 * 86_400_000) return "Earlier this week";
    return new Date(at).toLocaleDateString(undefined, { month: "long", year: new Date(at).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric" });
  };
  const days: Array<{ label: string; files: BridgeOfficeRecent[] }> = [];
  for (const file of files) {
    const name = label(officeFileAt(file));
    const day = days[days.length - 1]?.label === name ? days[days.length - 1]! : undefined;
    if (day) day.files.push(file);
    else days.push({ label: name, files: [file] });
  }
  return days;
}

type FileProps = { file: BridgeOfficeRecent; adding: boolean; nodeId?: string; onAdd: OfficeRecents["add"] extends (file: never) => infer Result ? () => Result : never };

const withoutExtension = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/i, "");
const whereWhen = (file: BridgeOfficeRecent, now: number) => {
  const at = officeFileAt(file);
  return [file.place || null, at ? shortWhen(at, now) : null].filter(Boolean).join(", ");
};

/** A file on the desk: a page, a slide or a grid with its own name on it. Pressing it opens it in its app. */
function Sheet({ file, adding, nodeId, onAdd }: FileProps) {
  const hub = useHub();
  const appName = APP_NAME.get(file.app) ?? "Office";
  const { opening, open } = useOpenFile(file);
  return (
    <li className="office-sheet" data-app={file.app}>
      <button type="button" className="office-paper" title={`Open ${file.name} in ${appName}`} aria-label={`Open ${file.name} in ${appName}`} disabled={opening} onClick={open}>
        {file.app === "excel" ? (
          <span className="office-grid" aria-hidden>
            <span className="office-grid-name">{withoutExtension(file.name)}</span>
          </span>
        ) : (
          <span className="office-paper-name" aria-hidden>
            {withoutExtension(file.name)}
          </span>
        )}
        <span className="office-paper-app" aria-hidden>
          <Icon name={opening ? "syncing" : (file.app as IconName)} size={20} animate={opening} />
        </span>
      </button>
      <div className="office-sheet-foot">
        <span className="min-w-0 flex-1">
          <span className="office-file-name" title={file.name}>
            {withoutExtension(file.name)}
          </span>
          <span className="office-file-where" data-open={file.open || undefined}>
            {file.open ? "Open now" : whereWhen(file, hub.now)}
          </span>
        </span>
        <AddFile file={file} adding={adding} nodeId={nodeId} onAdd={onAdd} />
      </div>
    </li>
  );
}

function FileRow({ file, adding, nodeId, onAdd }: FileProps) {
  const hub = useHub();
  const appName = APP_NAME.get(file.app) ?? "Office";
  const { opening, open } = useOpenFile(file);
  return (
    <li className="office-row">
      <Icon name={file.app as IconName} size={18} />
      <span className="office-file-name" title={file.name}>
        {withoutExtension(file.name)}
      </span>
      <span className="office-file-where">{whereWhen(file, hub.now)}</span>
      <span className="office-row-actions">
        <IconButton icon={opening ? "syncing" : "external"} label={`Open in ${appName}`} size="compact" disabled={opening} onClick={open} />
        <AddFile file={file} adding={adding} nodeId={nodeId} onAdd={onAdd} />
      </span>
    </li>
  );
}

/** Opens it in its app; an older Bridge opens one that syncs by its folder. */
function useOpenFile(file: BridgeOfficeRecent) {
  const hub = useHub();
  const [opening, setOpening] = useState(false);
  const open = () => {
    setOpening(true);
    void (async () => {
      try {
        await openBridgeOfficeRecent(file.handle);
      } catch (error) {
        const outdated = error instanceof Error && error.message === BRIDGE_OUTDATED && file.local && file.grantId && file.grantId !== "pending";
        try {
          if (!outdated) throw error;
          await openBridgeFile({ grantId: file.grantId!, relativePath: file.relativePath ?? file.name });
        } catch (failure) {
          hub.notify(humanizePublicFailure(failure));
        }
      } finally {
        setOpening(false);
      }
    })();
  };
  return { opening, open };
}

/** Adds it to Spectra, or opens it there once it is. */
function AddFile({ file, adding, nodeId, onAdd }: FileProps) {
  const hub = useHub();
  if (nodeId) return <InSpectra href={`/library?nodeId=${nodeId}`} name={file.name} />;
  const arriving = Boolean(file.grantId) || adding;
  return (
    <IconButton
      icon={arriving ? "syncing" : "add"}
      label={arriving ? "Arriving in Spectra" : file.local ? "Add to Spectra" : "Only in OneDrive: open it once to add it"}
      size="compact"
      disabled={arriving}
      className={file.local ? undefined : "opacity-45"}
      onClick={async () => {
        if (!file.local) {
          hub.notify(`${file.name} is only in OneDrive. Open it once so this computer keeps a copy, then add it.`);
          return;
        }
        try {
          await onAdd();
          hub.notify(`${file.name} syncs with Spectra now.`);
        } catch (error) {
          hub.notify(humanizePublicFailure(error));
        }
      }}
    />
  );
}

function InSpectra({ href, name }: { href: string; name: string }) {
  return (
    <Tooltip label="In Spectra. Open it there">
      <Link href={href} className="office-in" aria-label={`Open ${name} in Spectra`}>
        <Icon name="done" size={16} />
      </Link>
    </Tooltip>
  );
}

type Notebooks = { state: "none" | "loading" | "closed" | "open" | "failed"; list: BridgeNotebook[]; message?: string; load: (start: boolean) => Promise<void> };

function useNotebooks(available: boolean): Notebooks {
  const [listing, setListing] = useState<{ state: "loading" | "closed" | "open" | "failed"; list: BridgeNotebook[]; message?: string }>({ state: "loading", list: [] });
  const load = useCallback(async (start: boolean) => {
    try {
      const { running, notebooks } = await bridgeOnenoteNotebooks(start);
      setListing({ state: running ? "open" : "closed", list: notebooks });
    } catch (error) {
      setListing({ state: "failed", list: [], message: humanizePublicFailure(error) });
    }
  }, []);
  useEffect(() => {
    if (!available) return;
    // Never opens OneNote on its own: that waits for a press.
    const refresh = () => void load(false);
    const timer = window.setTimeout(refresh, 0);
    window.addEventListener("focus", refresh);
    const off = spectraBus.on("devices.changed", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      off();
    };
  }, [available, load]);
  return available ? { ...listing, load } : { state: "none", list: [], load };
}

function Notebooks({ notebooks, title }: { notebooks: Notebooks; title?: boolean }) {
  const hub = useHub();
  const [opening, setOpening] = useState<string | null>(null);
  return (
    <section className="office-day" aria-label="Notebooks">
      {title ? <h2 className="office-day-label">Notebooks</h2> : null}
      {notebooks.state === "open" && notebooks.list.length ? (
        <ol>
          {notebooks.list.map((notebook) => (
            <li key={notebook.id} className="office-row">
              <Icon name="onenote" size={18} />
              <span className="office-file-name" title={notebook.name}>
                {notebook.name}
              </span>
              <span className="office-file-where">{notebook.synced ? (notebook.part ?? "All of it syncs") : notebook.cloud ? "OneDrive" : "This computer"}</span>
              <span className="office-row-actions">
                <IconButton
                  icon={opening === notebook.id ? "syncing" : "external"}
                  label="Open in OneNote"
                  size="compact"
                  disabled={opening !== null}
                  onClick={async () => {
                    setOpening(notebook.id);
                    try {
                      await openBridgeNotebook(notebook.id);
                    } catch (error) {
                      hub.notify(humanizePublicFailure(error));
                    } finally {
                      setOpening(null);
                    }
                  }}
                />
                <IconButton
                  icon={notebook.synced ? "done" : "add"}
                  label={notebook.synced ? "Choose sections and pages" : "Add to Spectra"}
                  size="compact"
                  className={notebook.synced ? "office-in" : undefined}
                  onClick={() => hub.openNotebooks(notebook.name)}
                />
              </span>
            </li>
          ))}
        </ol>
      ) : notebooks.state === "closed" ? (
        <p className="office-none">
          OneNote is closed.{" "}
          <button type="button" className="notebooks-inline" onClick={() => void notebooks.load(true)}>
            Open OneNote
          </button>{" "}
          to see your notebooks.
        </p>
      ) : (
        <p className="office-none">
          {notebooks.state === "loading" ? "Asking OneNote for its notebooks…" : notebooks.state === "failed" ? notebooks.message : "No notebooks are open in OneNote."}
        </p>
      )}
    </section>
  );
}
