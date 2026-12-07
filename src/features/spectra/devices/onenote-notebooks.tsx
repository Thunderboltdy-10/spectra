"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  BRIDGE_OUTDATED,
  bridgeNotebookContents,
  bridgeOnenoteNotebooks,
  isNotebookLink,
  openBridgeNotebookLink,
  selectBridgeNotebook,
  type BridgeNotebook,
  type BridgeNotebookChoice,
  type BridgeNotebookContents,
} from "../bridge/client";
import { humanizePublicFailure } from "../bridge/humanize";
import { spectraBus } from "../events";

/** What the picker asks of this computer's Bridge. A lab passes its own. */
export type OnenoteBridge = {
  notebooks: (start: boolean) => Promise<{ running: boolean; notebooks: BridgeNotebook[] }>;
  contents: (notebookId: string) => Promise<BridgeNotebookContents>;
  select: (notebookId: string, choice?: BridgeNotebookChoice) => Promise<unknown>;
  openLink: (link: string) => Promise<unknown>;
};

const LOCAL_BRIDGE: OnenoteBridge = {
  notebooks: bridgeOnenoteNotebooks,
  contents: bridgeNotebookContents,
  select: selectBridgeNotebook,
  openLink: openBridgeNotebookLink,
};

type Listing =
  | { state: "loading" }
  | { state: "closed" }
  | { state: "open"; notebooks: BridgeNotebook[] }
  | { state: "failed"; message: string };

/** The OneNote picker as the Devices hub opens it. */
export function NotebooksDialog({ open, name, onClose, bridge }: { open: boolean; name?: string; onClose: () => void; bridge?: OnenoteBridge }) {
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="notebooks-dialog">
        <DialogHeader>
          <DialogTitle>OneNote notebooks</DialogTitle>
          <DialogDescription>Spectra syncs with OneNote on this computer, and OneNote keeps your other devices up to date.</DialogDescription>
        </DialogHeader>
        <OnenoteNotebooks bridge={bridge} name={name} />
      </DialogContent>
    </Dialog>
  );
}

/*
 * The notebooks open in OneNote on this computer, to choose which sync, and
 * which of their sections and pages. Notebook ids are this computer's own:
 * they go to its Bridge and nowhere else.
 */
export function OnenoteNotebooks({
  name,
  bridge = LOCAL_BRIDGE,
  onSaved,
}: {
  name?: string;
  bridge?: OnenoteBridge;
  /** Said elsewhere once a choice is saved (the Add sheet closes and says it); otherwise said here. */
  onSaved?: (said: string) => void;
}) {
  const [listing, setListing] = useState<Listing>({ state: "loading" });
  const [opened, setOpened] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const wanted = useRef(name);

  const load = useCallback(
    async (start: boolean) => {
      setListing((current) => (current.state === "open" ? current : { state: "loading" }));
      try {
        const { running, notebooks } = await bridge.notebooks(start);
        setListing(running ? { state: "open", notebooks } : { state: "closed" });
        // Asked for by name, it opens by itself, once.
        const asked = running && wanted.current ? notebooks.find((notebook) => notebook.name === wanted.current) : undefined;
        if (asked) {
          wanted.current = undefined;
          setOpened(asked.id);
        }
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

  async function openLink(event: FormEvent) {
    event.preventDefault();
    if (!isNotebookLink(link)) {
      setNote("Paste a OneDrive or SharePoint link to a notebook.");
      return;
    }
    setWorking(true);
    setNote(null);
    try {
      await bridge.openLink(link.trim());
      setLink("");
      setNote("OneNote is opening the notebook. It shows up here once it's open.");
      await load(false);
    } catch (error) {
      setNote(humanizePublicFailure(error));
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="notebooks">
      {listing.state === "loading" ? (
        <p className="notebooks-quiet" role="status">
          Asking OneNote for its notebooks…
        </p>
      ) : null}
      {listing.state === "failed" ? (
        <p className="notebooks-quiet" role="alert">
          {listing.message}{" "}
          <button type="button" className="notebooks-inline" onClick={() => void load(false)}>
            Try again
          </button>
        </p>
      ) : null}
      {listing.state === "closed" ? (
        <div className="notebooks-closed">
          <p>OneNote is closed on this computer.</p>
          <Button variant="primary" size="sm" onClick={() => load(true)}>
            Open OneNote
          </Button>
        </div>
      ) : null}
      {listing.state === "open" && !listing.notebooks.length ? (
        <p className="notebooks-quiet">No notebooks are open in OneNote. Open one there, or paste a link to a shared one below.</p>
      ) : null}
      {listing.state === "open" && listing.notebooks.length ? (
        <ul className="notebooks-list">
          {listing.notebooks.map((notebook) => (
            <li key={notebook.id} className="notebook" data-open={opened === notebook.id || undefined}>
              <button type="button" className="notebook-main" aria-expanded={opened === notebook.id} onClick={() => setOpened(opened === notebook.id ? null : notebook.id)}>
                <Icon name="onenote" size={20} />
                <span className="min-w-0 flex-1">
                  <span className="notebook-name">{notebook.name}</span>
                  <span className="notebook-where">{notebook.cloud ? "On OneDrive" : "On this computer"}</span>
                </span>
                {notebook.synced ? (
                  <span className="notebook-synced">
                    <Icon name="done" size={14} />
                    {notebook.part ?? "All of it syncs"}
                  </span>
                ) : null}
                <Icon name="chevronDown" size={14} className="notebook-chevron" />
              </button>
              {opened === notebook.id ? (
                <NotebookChoice
                  notebook={notebook}
                  bridge={bridge}
                  onSaved={async (said) => {
                    spectraBus.emit("devices.changed", {});
                    if (onSaved) {
                      onSaved(said);
                      return;
                    }
                    setNote(said);
                    setOpened(null);
                    await load(false);
                  }}
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {note ? (
        <p className="notebooks-note" role="status">
          {note}
        </p>
      ) : null}

      {/* A Bridge that can't list notebooks can't open one from a link either. */}
      {listing.state === "failed" ? null : (
        <form className="notebooks-link" onSubmit={(event) => void openLink(event)}>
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
            <Button type="submit" variant="secondary" size="sm" disabled={!link.trim() || working}>
              {working ? "Opening…" : "Open"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

type Section = BridgeNotebookContents["sections"][number];
type Picked = { whole: boolean; sections: ReadonlySet<string>; pages: ReadonlySet<string> };
type Contents = { state: "loading" } | { state: "ready"; contents: BridgeNotebookContents } | { state: "outdated" } | { state: "failed"; message: string };

const picksOf = (contents: BridgeNotebookContents): Picked =>
  contents.choice
    ? { whole: false, sections: new Set(contents.choice.sections), pages: new Set(contents.choice.pages) }
    : { whole: true, sections: new Set(), pages: new Set() };

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** "2 sections and 1 page": what a choice comes to, as the Bridge says it too. */
export function pickedWords(picked: Pick<Picked, "sections" | "pages">) {
  const parts = [picked.sections.size ? plural(picked.sections.size, "section") : null, picked.pages.size ? plural(picked.pages.size, "page") : null];
  return parts.filter(Boolean).join(" and ");
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((id) => b.has(id));
const samePick = (a: Picked, b: Picked) => a.whole === b.whole && (a.whole || (sameSet(a.sections, b.sections) && sameSet(a.pages, b.pages)));

/** Ticked or unticked by a press: a section stands for all its pages, the ones added later too. */
export function pickSection(picked: Picked, sections: readonly Section[], section: Section, on: boolean): Picked {
  const from = picked.whole ? { sections: new Set(sections.map((entry) => entry.id)), pages: new Set<string>() } : { sections: new Set(picked.sections), pages: new Set(picked.pages) };
  for (const page of section.pages) from.pages.delete(page.id);
  if (on) from.sections.add(section.id);
  else from.sections.delete(section.id);
  return { whole: false, ...from };
}

/** One page, with its subpages. Every page of a section ticked is the section. */
export function pickPage(picked: Picked, sections: readonly Section[], section: Section, pageId: string, on: boolean): Picked {
  const next = { sections: new Set(picked.whole ? sections.map((entry) => entry.id) : picked.sections), pages: new Set(picked.whole ? [] : picked.pages) };
  if (next.sections.has(section.id)) {
    if (on) return { whole: false, ...next };
    next.sections.delete(section.id);
    for (const page of section.pages) next.pages.add(page.id);
  }
  if (on) next.pages.add(pageId);
  else next.pages.delete(pageId);
  if (section.pages.length > 0 && section.pages.every((page) => next.pages.has(page.id))) {
    for (const page of section.pages) next.pages.delete(page.id);
    next.sections.add(section.id);
  }
  return { whole: false, ...next };
}

/** A notebook opened: all of it, or the sections and pages ticked. */
function NotebookChoice({ notebook, bridge, onSaved }: { notebook: BridgeNotebook; bridge: OnenoteBridge; onSaved: (said: string) => Promise<void> }) {
  const [read, setRead] = useState<Contents>({ state: "loading" });
  const [picked, setPicked] = useState<Picked>({ whole: true, sections: new Set(), pages: new Set() });
  const [spread, setSpread] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const notebookId = notebook.id;

  const look = useCallback(async () => {
    setRead({ state: "loading" });
    try {
      const contents = await bridge.contents(notebookId);
      const picks = picksOf(contents);
      setPicked(picks);
      // A section only some pages of sync opens, so they are seen.
      setSpread(new Set(contents.sections.filter((section) => section.pages.some((page) => picks.pages.has(page.id))).map((section) => section.id)));
      setRead({ state: "ready", contents });
    } catch (error) {
      setRead(error instanceof Error && error.message === BRIDGE_OUTDATED ? { state: "outdated" } : { state: "failed", message: humanizePublicFailure(error) });
    }
  }, [bridge, notebookId]);
  useEffect(() => {
    const timer = setTimeout(() => void look(), 0);
    return () => clearTimeout(timer);
  }, [look]);

  const groups = useMemo(() => {
    if (read.state !== "ready") return [];
    const list: Array<{ title: string; sections: Section[] }> = [];
    for (const section of read.contents.sections) {
      const title = section.groups.join(" › ");
      const last = list.find((group) => group.title === title);
      if (last) last.sections.push(section);
      else list.push({ title, sections: [section] });
    }
    return list;
  }, [read]);

  const start = read.state === "ready" ? picksOf(read.contents) : null;
  const changed = !notebook.synced || (start !== null && !samePick(picked, start));
  const nothing = !picked.whole && !picked.sections.size && !picked.pages.size;
  const sections = read.state === "ready" ? read.contents.sections : [];
  // Something that syncs now would stop.
  const leaving = notebook.synced && start !== null && sections.some((section) => section.pages.some((page) => hasPage(start, section, page.id) && !hasPage(picked, section, page.id)));

  async function save() {
    setSaving(true);
    setFailed(null);
    try {
      await bridge.select(notebookId, picked.whole ? undefined : { sections: [...picked.sections], pages: [...picked.pages] });
      await onSaved(
        notebook.synced
          ? picked.whole ? `All of ${notebook.name} syncs now.` : `${pickedWords(picked)} of ${notebook.name} ${picked.sections.size + picked.pages.size === 1 ? "syncs" : "sync"} now.`
          : `Syncing ${picked.whole ? notebook.name : `${pickedWords(picked)} of ${notebook.name}`}. Pages arrive as whiteboards in a moment.`,
      );
    } catch (error) {
      setFailed(humanizePublicFailure(error));
      setSaving(false);
    }
  }

  return (
    <div className="notebook-choice">
      {read.state === "loading" ? (
        <p className="notebooks-quiet" role="status">
          Reading its sections and pages…
        </p>
      ) : read.state === "failed" ? (
        <p className="notebooks-quiet" role="alert">
          {read.message}{" "}
          <button type="button" className="notebooks-inline" onClick={() => void look()}>
            Try again
          </button>
        </p>
      ) : read.state === "outdated" ? (
        <p className="notebooks-quiet">{notebook.synced ? "All of it syncs." : "All of it will sync."} To pick sections and pages, update Spectra for desktop from this page.</p>
      ) : (
        <>
          <label className="notebook-tick" data-whole>
            <input
              type="checkbox"
              checked={picked.whole}
              onChange={(event) => setPicked(event.target.checked ? { whole: true, sections: new Set(), pages: new Set() } : { whole: false, sections: new Set(), pages: new Set() })}
            />
            <span className="min-w-0 flex-1">
              <span className="notebook-name">The whole notebook</span>
              <span className="notebook-where">Everything in it, and anything added later</span>
            </span>
          </label>
          <div className="notebook-tree">
            {groups.map((group) => (
              <div key={group.title}>
                {group.title ? <p className="notebook-group">{group.title}</p> : null}
                <ul>
                  {group.sections.map((section) => {
                    const all = picked.whole || picked.sections.has(section.id);
                    const some = !all && section.pages.some((page) => picked.pages.has(page.id));
                    const open = spread.has(section.id);
                    return (
                      <li key={section.id}>
                        <div className="notebook-section">
                          <label className="notebook-tick" data-locked={!section.readable || undefined}>
                            <input
                              type="checkbox"
                              checked={all}
                              disabled={!section.readable}
                              ref={(node) => {
                                if (node) node.indeterminate = some;
                              }}
                              onChange={(event) => setPicked((current) => pickSection(current, sections, section, event.target.checked))}
                            />
                            <span className="min-w-0 truncate">{section.name}</span>
                          </label>
                          <span className="notebook-count">{section.readable ? plural(section.pages.length, "page") : "Locked with a password"}</span>
                          {section.readable && section.pages.length ? (
                            <button
                              type="button"
                              className="notebook-spread"
                              aria-expanded={open}
                              aria-label={open ? `Hide the pages of ${section.name}` : `Show the pages of ${section.name}`}
                              onClick={() =>
                                setSpread((current) => {
                                  const next = new Set(current);
                                  if (!next.delete(section.id)) next.add(section.id);
                                  return next;
                                })
                              }
                            >
                              <Icon name={open ? "chevronDown" : "chevronRight"} size={14} />
                            </button>
                          ) : null}
                        </div>
                        {open ? (
                          <ul className="notebook-pages">
                            {section.pages.map((page) => (
                              <li key={page.id}>
                                <label className="notebook-tick">
                                  <input
                                    type="checkbox"
                                    checked={all || picked.pages.has(page.id)}
                                    onChange={(event) => setPicked((current) => pickPage(current, sections, section, page.id, event.target.checked))}
                                  />
                                  <span className="min-w-0 flex-1 truncate">{page.title || "Untitled page"}</span>
                                  {page.subpages ? <span className="notebook-count">with {plural(page.subpages, "subpage")}</span> : null}
                                </label>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {!sections.length ? <p className="notebooks-quiet">Nothing in this notebook yet.</p> : null}
          </div>
        </>
      )}

      {read.state === "ready" || (read.state === "outdated" && !notebook.synced) ? (
        <div className="notebook-foot">
          <p>
            {failed ? (
              <span role="alert" className="text-[var(--danger)]">{failed}</span>
            ) : nothing ? (
              "Tick what should sync."
            ) : leaving ? (
              "Pages you leave out go to Spectra's bin. OneNote keeps them."
            ) : null}
          </p>
          <Button variant="primary" size="sm" disabled={saving || nothing || !changed} onClick={() => void save()}>
            {saving ? "Starting…" : notebook.synced ? "Save" : picked.whole ? "Sync the notebook" : nothing ? "Sync" : `Sync ${pickedWords(picked)}`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function hasPage(picked: Picked, section: Section, pageId: string) {
  return picked.whole || picked.sections.has(section.id) || picked.pages.has(pageId);
}
