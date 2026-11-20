"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import {
  bridgeOnenoteNotebooks,
  isNotebookLink,
  openBridgeNotebookLink,
  selectBridgeNotebook,
  type BridgeNotebook,
} from "../bridge/client";
import { humanizePublicFailure } from "../bridge/humanize";
import { spectraBus } from "../events";

/** What the picker asks of this computer's Bridge. A lab passes its own. */
export type OnenoteBridge = {
  notebooks: (
    start: boolean,
  ) => Promise<{ running: boolean; notebooks: BridgeNotebook[] }>;
  select: (notebookId: string) => Promise<unknown>;
  openLink: (link: string) => Promise<unknown>;
};

const LOCAL_BRIDGE: OnenoteBridge = {
  notebooks: bridgeOnenoteNotebooks,
  select: selectBridgeNotebook,
  openLink: openBridgeNotebookLink,
};

type Listing =
  | { state: "loading" }
  | { state: "closed" }
  | { state: "open"; notebooks: BridgeNotebook[] }
  | { state: "failed"; message: string };

/*
 * The notebooks open in OneNote on this computer, to choose which sync. It
 * opens in place of the folder grid's add buttons and spans the whole row.
 * Notebook ids are this computer's own: they go to its Bridge and nowhere else.
 */
export function OnenoteNotebooks({
  onClose,
  bridge = LOCAL_BRIDGE,
}: {
  onClose: () => void;
  bridge?: OnenoteBridge;
}) {
  const [listing, setListing] = useState<Listing>({ state: "loading" });
  const [working, setWorking] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [taken, setTaken] = useState<string | null>(null);

  const load = useCallback(
    async (start: boolean) => {
      setListing({ state: "loading" });
      try {
        const { running, notebooks } = await bridge.notebooks(start);
        setListing(
          running ? { state: "open", notebooks } : { state: "closed" },
        );
      } catch (error) {
        setListing({ state: "failed", message: humanizePublicFailure(error) });
      }
    },
    [bridge],
  );

  useEffect(() => {
    // The first look never opens OneNote by itself: that waits for a press.
    const timer = setTimeout(() => void load(false), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function sync(notebook: BridgeNotebook) {
    setWorking(notebook.id);
    setNote(null);
    try {
      await bridge.select(notebook.id);
      spectraBus.emit("devices.changed", {});
      setTaken(notebook.id);
      setListing((current) =>
        current.state === "open"
          ? {
              state: "open",
              notebooks: current.notebooks.map((entry) =>
                entry.id === notebook.id ? { ...entry, synced: true } : entry,
              ),
            }
          : current,
      );
      setNote(
        `Syncing ${notebook.name}. Its pages arrive as whiteboards in a moment.`,
      );
    } catch (error) {
      setNote(humanizePublicFailure(error));
    } finally {
      setWorking(null);
    }
  }

  async function openLink(event: FormEvent) {
    event.preventDefault();
    if (!isNotebookLink(link)) {
      setNote("Paste a OneDrive or SharePoint link to a notebook.");
      return;
    }
    setWorking("link");
    setNote(null);
    try {
      await bridge.openLink(link.trim());
      setLink("");
      setNote(
        "OneNote is opening the notebook. It shows up here once it's open.",
      );
      await load(false);
    } catch (error) {
      setNote(humanizePublicFailure(error));
    } finally {
      setWorking(null);
    }
  }

  return (
    <li className="device-onenote" aria-label="OneNote notebooks">
      <header className="device-onenote-head">
        <Icon name="notebook" size={16} />
        <h4>OneNote notebooks</h4>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Done
        </Button>
      </header>
      <p className="device-onenote-about">
        Spectra syncs with OneNote on this computer, and OneNote keeps your
        other devices up to date.
      </p>

      {listing.state === "loading" ? (
        <p className="device-onenote-quiet" role="status">
          Asking OneNote for its notebooks…
        </p>
      ) : null}
      {listing.state === "failed" ? (
        <p className="device-onenote-quiet" role="alert">
          {listing.message}{" "}
          <button
            type="button"
            className="device-onenote-inline"
            onClick={() => void load(false)}
          >
            Try again
          </button>
        </p>
      ) : null}
      {listing.state === "closed" ? (
        <div className="device-onenote-closed">
          <p>OneNote is closed on this computer.</p>
          <Button variant="primary" size="sm" onClick={() => void load(true)}>
            Open OneNote
          </Button>
        </div>
      ) : null}
      {listing.state === "open" && !listing.notebooks.length ? (
        <p className="device-onenote-quiet">
          No notebooks are open in OneNote. Open one there, or paste a link to a
          shared one below.
        </p>
      ) : null}
      {listing.state === "open" && listing.notebooks.length ? (
        <ul className="device-onenote-list">
          {listing.notebooks.map((notebook) => (
            <li
              key={notebook.id}
              data-synced={notebook.synced || undefined}
              data-taken={taken === notebook.id || undefined}
            >
              <span className="device-onenote-name">{notebook.name}</span>
              <span className="device-onenote-where">
                {notebook.cloud ? "On OneDrive" : "On this computer"}
              </span>
              {notebook.synced ? (
                <span className="device-onenote-syncing">
                  <Icon name="done" size={14} />
                  Syncing
                </span>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={working !== null}
                  onClick={() => void sync(notebook)}
                >
                  {working === notebook.id ? (
                    "Starting…"
                  ) : (
                    <>
                      <Icon name="add" size={14} />
                      Sync
                    </>
                  )}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {/* A Bridge that can't list notebooks can't open one from a link either. */}
      {listing.state === "failed" ? null : (
        <form
          className="device-onenote-link"
          onSubmit={(event) => void openLink(event)}
        >
          <label htmlFor="onenote-link">Open a shared notebook</label>
          <div>
            <input
              id="onenote-link"
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="OneDrive or SharePoint link"
              value={link}
              onChange={(event) => setLink(event.target.value)}
            />
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              disabled={!link.trim() || working !== null}
            >
              {working === "link" ? "Opening…" : "Open"}
            </Button>
          </div>
        </form>
      )}

      {note ? (
        <p className="device-onenote-note" role="status">
          {note}
        </p>
      ) : null}
    </li>
  );
}
