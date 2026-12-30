"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { Tooltip } from "@/components/ui/tooltip";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Icon } from "@/components/icons/icon";
import type { IconName } from "@/components/icons/glyphs";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SearchField } from "@/components/ui/search-field";
import { toast } from "@/components/ui/toast";
import { deviceFiles, leftOutWords } from "./file-drop";
import { bringEach } from "./import-kinds";
import { SyncStateMark } from "../sync/sync-state-mark";
import { runLocalDeviceAction, thisComputerId } from "../devices/device-actions";
import { ContainerRows } from "../devices/place-in-menu";
import { addFoundOnBridge, DEVICES_HREF, filesFoundOnBridge, readFoundOnBridge, type BridgeFile, type BridgeFilesSelected, type BridgeFound } from "../bridge/client";
import { placeWhenSynced } from "../bridge/place-synced";
import { useBridgeHealth } from "../bridge/use-bridge";
import {
  importCloud,
  importDriveFolder,
  importOneDriveFolder,
  notionTreeRound,
  type FolderRound,
  driveAccess,
  hereForReturn,
  listDrive,
  listOneDrive,
  notionTree,
  type NotionTreeContainer,
  type NotionTreePage,
  type OneDriveEntry,
  pickDriveItems,
  searchNotionPages,
  searchDrive,
  searchOneDrive,
  type AlreadyIn,
  type DrivePick,
  type NotionPageChoice,
  type OneDriveHit,
} from "../connectors/cloud-links";
import { startConnect } from "../connectors/start-connect";
import { importJobs, newJobId } from "../connectors/background-imports";
import { sayStarted } from "../connectors/coming-toast";
import { openConnectSheet } from "../connections/connect-sheet-store";
import { SOURCE_TINT, sourceTint, useConnectedSources, type ConnectedSource } from "./connected-section";
import type { SourceData } from "./source-data";
import { reach } from "../onboarding/first-run";
import { useSetupScene } from "../onboarding/setup-scene";
import { OnenoteNotebooks } from "../devices/onenote-notebooks";
import { matchNotes, syncNotes, useFoundHere, useNotesHere, type NoteHit } from "./add-sheet-here";
import { PlanStrip, placesOf, useAddPlan, useGuessedPlaces, type PickedItem } from "./add-sheet-plan";
import type { PlanLine } from "../../../../shared/add-plan";

/*
 * The Add sheet (docs/workspace/01-map.md, "New and Add"; 02-sync.md, "Sync
 * and Copy"). Sources on the left, a browser for the chosen one on the right,
 * and a footer that says what is ticked and where it goes, with two answers,
 * each one press: Copy (Spectra's own) or Sync (both ways). Where only a copy
 * is possible (files from this browser) there is one button, Add. The place is
 * chosen already, from what each thing is about, and anything worth knowing
 * first (it is here already, it holds a folder that syncs) is said above the
 * footer before either is pressed (add-sheet-plan.tsx).
 */

export type AddSheetRequest = {
  /** The source to start on: "device" or a Connected key. */
  sourceKey?: string;
  /** Where things go unless the person picks another place. */
  place: Place;
  /** Always this place, even at the top of the Library, over the place remembered for the source. */
  fixedPlace?: boolean;
};

export type Place = { nodeId: string | null; name: string };

type Mode = "sync" | "copy";
/** What came in first: a single file opens, a folder opens in the Library. */
export type AddedTarget = { workId: string } | { nodeId: string };
type Outcome = {
  added: number;
  noun: string;
  note?: string;
  place?: Place;
  first?: AddedTarget;
  /** Picked things that did not come in, by name. */
  missed?: string[];
  /** Folders whose files come in after the sheet closes (connectors/source-walks.tsx), by name. */
  coming?: string[];
  /** Files Spectra already had elsewhere, not brought in twice: the sheet says where, and offers them anyway. */
  already?: AlreadyHere[];
};

type AlreadyHere = AlreadyIn & { again: () => Promise<string | undefined> };

/** Where a run puts each thing, and which it leaves alone. */
type Into = {
  at: (id: string) => Place;
  /** Already here and in step (add-sheet-plan.tsx). */
  skip: ReadonlySet<string>;
  /** Nobody chose the place and nothing said it: something named only later (a folder on a computer) can still be placed by its name. */
  open: boolean;
};

/** What there is to look at in Setup when nothing of theirs can be ticked right here: a Drive like anyone's. */
const EXAMPLE_SOURCE: ConnectedSource = { key: "example", kind: "google", glyph: "google", name: "Google Drive", state: "synced" };
/** Its things are listed in the sheet itself: a computer has a window of its own to pick in, and so does Google. */
const listsHere = (source: ConnectedSource) => (source.kind === "microsoft" || source.kind === "notion") && source.state === "synced";
const EXAMPLE_ROWS: Row[] = [
  { id: "economics", name: "Economics", glyph: "folder", detail: "12 files" },
  { id: "biology", name: "Biology", glyph: "folder", detail: "8 files" },
  { id: "essay", name: "History essay draft.docx", glyph: "document", detail: "Yesterday" },
  { id: "results", name: "Lab results.xlsx", glyph: "sheet", detail: "Monday" },
  { id: "slides", name: "Group presentation.pptx", glyph: "slides", detail: "12 Dec" },
];

/** What a source's browser has ticked, as the footer needs it. */
type Picked = {
  /** Each thing, for where it belongs and what adding it comes to. Left out while nothing has a name yet. */
  items?: readonly PickedItem[];
  /** Something to say whatever is picked. */
  note?: PlanLine;
  /** "3 files, 1 folder". */
  summary: string;
  /** How many things are ticked: several can go into one new folder. */
  count: number;
  modes: readonly Mode[];
  /** A folder or page tree: its files come in after the sheet closes, so the sheet closes when it is pressed. */
  background?: boolean;
  run: (mode: Mode, into: Into, progress: (done: number, total: number) => void) => Promise<Outcome | null>;
};

const DEVICE_KEY = "device";
/** A OneNote notebook, picked through this computer's Spectra for desktop. */
const ONENOTE_KEY = "onenote";
/** Where the sheet starts: find by name, or say where it is. */
const ANYWHERE_KEY = "anywhere";
const placeKey = (sourceKey: string) => `spectra.add.place.${sourceKey}`;

function readStored<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeStored(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Remembering is a convenience; the sheet works without it.
  }
}

export function count(amount: number, one: string, many = `${one}s`) {
  return `${amount} ${amount === 1 ? one : many}`;
}

/** "3 files, 1 folder", leaving out what there is none of. */
export function pickedSummary(parts: Array<[number, string, string?]>) {
  return parts.filter(([amount]) => amount > 0).map(([amount, one, many]) => count(amount, one, many)).join(", ");
}

type SheetProps = {
  onClose: () => void;
  /**
   * One file from this browser into the place, as a copy, quietly. Resolves
   * with the new work, or null. Left out (Connections), files from this
   * browser are added through the Library's own sheet.
   */
  onUpload?: (file: File, parentNodeId: string | null) => Promise<string | null>;
  /** The toast's Show: the place in the Library. */
  onShow: (place: Place) => void;
  /**
   * What came in, opened once it is there: one file opens, a folder opens in
   * the Library. Left out (Connections), nothing opens and the toast offers
   * the Library instead.
   */
  onOpen?: (target: AddedTarget) => void;
  /** Opened from one account (Connections): only that source, no list of the others. */
  lockSource?: boolean;
};

export function AddSheet({ request, ...props }: SheetProps & { request: AddSheetRequest | null }) {
  // Setup is showing it (08): the page and Setup's words stay in reach beside it, and nothing it picks is really added.
  const { rehearsal } = useSetupScene();
  return (
    <Dialog modal={!rehearsal} open={request !== null} onOpenChange={(open) => !open && props.onClose()}>
      {request ? <AddSheetBody request={request} rehearsal={rehearsal} {...props} /> : null}
    </Dialog>
  );
}

const DONE_PAUSE_MS = 650;
const NO_UPLOAD = () => Promise.resolve(null);
const NONE_SKIPPED: ReadonlySet<string> = new Set();

function AddSheetBody({ request, rehearsal, onClose, onUpload, onShow, onOpen, lockSource }: SheetProps & { request: AddSheetRequest; rehearsal: boolean }) {
  const connected = useConnectedSources();
  const sources = useMemo(() => {
    const mine = (connected?.sources ?? []) as ConnectedSource[];
    if (!rehearsal || !connected || mine.some(listsHere)) return mine;
    return [{ ...EXAMPLE_SOURCE, ...(mine.length ? { name: "An example", glyph: "folder" as const } : {}) }, ...mine];
  }, [connected, rehearsal]);
  const [asked, setSourceKey] = useState(request.sourceKey ?? (lockSource ? DEVICE_KEY : rehearsal ? "" : ANYWHERE_KEY));
  // Being shown, it opens on what there is to pick from.
  const sourceKey = asked || (sources.find(listsHere) ?? sources[0])?.key || ANYWHERE_KEY;
  const source = sources.find((entry) => entry.key === sourceKey) ?? null;
  const [picked, setPicked] = useState<Picked | null>(null);
  const [placeChoice, setPlaceChoice] = useState<Record<string, Place>>({});
  // Opened inside a folder, that folder is where things go; from the top of the Library, the place last used for the source.
  const remembered = useMemo(
    () => (request.fixedPlace || request.place.nodeId ? null : readStored<Place>(placeKey(sourceKey))),
    [request.fixedPlace, request.place.nodeId, sourceKey],
  );
  const chosenPlace = placeChoice[sourceKey];
  // Files from this browser can only be copied: one button, Add, and no question.
  const copyOnly = sourceKey === DEVICE_KEY || (picked !== null && !picked.modes.includes("sync"));
  // Opened inside a folder, that is the place; otherwise each thing goes where it belongs, until the person says where.
  const guessing = !chosenPlace && !request.fixedPlace && !request.place.nodeId;
  const guessed = useGuessedPlaces(picked?.items, guessing, !copyOnly);
  const plan = useAddPlan(picked?.items);
  const fallback = chosenPlace ?? (request.fixedPlace || request.place.nodeId ? request.place : remembered ?? request.place);
  const placeFor = (id: string): Place => {
    const guess = guessing ? guessed.get(id) : undefined;
    return plan.settled.get(id) ?? (guess ? { nodeId: guess.nodeId, name: guess.name } : fallback);
  };
  const items = picked?.items ?? [];
  // What Sync would do something for. With all of it here already, a copy is still there to be made.
  const syncing = items.filter((item) => !plan.skip.has(item.id));
  const nothingToSync = items.length > 0 && syncing.length === 0;
  const adding = nothingToSync ? items : syncing;
  const places = placesOf(adding, placeFor);
  const place = places.length === 1 ? places[0]!.place : places.length ? { nodeId: null, name: `${places.length} places` } : fallback;
  /** Shown, not used: what the press would have done, for as long as that is what is ticked. */
  const [shown, setShown] = useState<{ of: Picked; text: string } | null>(null);
  const lines = shown && shown.of === picked ? [{ key: "shown", kind: "place" as const, text: shown.text }] : [...(picked?.note ? [picked.note] : []), ...plan.lines, ...placeLines(adding, places, guessing ? guessed : new Map())];
  const [running, setRunning] = useState<{ mode: Mode; done: number; total: number } | null>(null);
  const [finished, setFinished] = useState(false);
  const [grouping, setGrouping] = useState<{ on: boolean; name: string }>({ on: false, name: "" });
  // Files Spectra already has elsewhere, after the rest came in: said here before the sheet goes.
  const [already, setAlready] = useState<{ items: AlreadyHere[]; outcome: Outcome; mode: Mode; into: Place } | null>(null);
  const createFolder = useMutation(api.orgTree.createFolder);
  const groupable = Boolean(picked && picked.count > 1);

  const router = useRouter();
  const upload = onUpload ?? NO_UPLOAD;
  // Another source starts with nothing ticked.
  const choose = (key: string) => {
    if (running) return;
    if (key === DEVICE_KEY && !onUpload) {
      onClose();
      router.push(`/library?add=${DEVICE_KEY}`);
      return;
    }
    setPicked(null);
    setAlready(null);
    setSourceKey(key);
  };

  /** What came in, said once the sheet has gone: one thing opens, otherwise the toast offers the place. */
  const conclude = (outcome: Outcome, mode: Mode, into: Place, given: { id?: string | number; duration?: number }) => {
    let said = given;
    const where = outcome.place ?? into;
    const missed = missedNote(outcome.missed);
    const coming = outcome.coming ?? [];
    onClose();
    if (!outcome.added && !coming.length) {
      if (missed) toast.error(missed, said);
      else toast(outcome.note ?? "Nothing new was added.", said);
      return;
    }
    reach("first_add");
    if (missed) toast.error(missed);
    // Folders still coming in: one word follows them from here until they are in (connectors/source-walks.tsx).
    if (coming.length) {
      sayStarted(coming.length === 1 ? `Bringing in “${coming[0]}”` : `Bringing in ${coming.length} folders`, {
        description: `Into ${where.name}. Files appear there as they arrive.`, duration: 60_000,
      });
      if (said.id !== undefined) toast.dismiss(said.id);
      if (!outcome.added) return;
    }
    // One thing opens; several, put in a new folder, open as that folder; otherwise the toast offers the place.
    const grouped: AddedTarget | undefined = into.nodeId !== place.nodeId && into.nodeId ? { nodeId: into.nodeId } : undefined;
    const target = grouped ?? (picked?.count === 1 || outcome.added === 1 ? outcome.first : undefined);
    const words = `${count(outcome.added, outcome.noun)} ${mode === "sync" ? "syncing" : "added"} in ${where.name}.`;
    if (coming.length) said = {};
    if (onOpen && target) {
      onOpen(target);
      toast.success(words, { ...said, description: outcome.note });
      return;
    }
    const shown = target && "nodeId" in target ? { nodeId: target.nodeId, name: where.name } : where;
    toast.success(words, { ...said, description: outcome.note, action: { label: onOpen ? "Show" : "See in Library", onClick: () => onShow(shown) } });
  };

  /** "Bring in anyway": the files Spectra had elsewhere come in as new ones after all. */
  const bringAnyway = async () => {
    if (!already || running) return;
    setRunning({ mode: already.mode, done: 0, total: already.items.length });
    let added = 0;
    let first: AddedTarget | undefined = already.outcome.first;
    const missed = [...(already.outcome.missed ?? [])];
    try {
      for (const [index, item] of already.items.entries()) {
        try {
          const workId = await item.again();
          if (workId) {
            added += 1;
            first ??= { workId };
          }
        } catch {
          missed.push(item.name);
        }
        setRunning({ mode: already.mode, done: index + 1, total: already.items.length });
      }
      conclude({ ...already.outcome, added: already.outcome.added + added, first, missed, already: undefined }, already.mode, already.into, {});
    } finally {
      setRunning(null);
      setAlready(null);
    }
  };

  const run = async (mode: Mode) => {
    if (!picked || running || (mode === "sync" && nothingToSync)) return;
    if (rehearsal) {
      setShown({ of: picked, text: `${picked.summary} would ${mode === "sync" ? "come in and stay in sync" : "come in as a copy"}. Nothing was added this time.` });
      return;
    }
    setRunning({ mode, done: 0, total: 0 });
    /* A folder comes in over minutes anyway: the sheet goes at once and a word says what is happening,
       then becomes what happened. */
    const pending = picked.background
      ? toast(`Adding ${picked.summary} to ${places.length > 1 ? "where each belongs" : place.name}…`, { duration: Infinity })
      : undefined;
    if (pending !== undefined) onClose();
    const said = pending === undefined ? {} : { id: pending, duration: undefined };
    try {
      // Several things, asked to stay together: one new folder in the place, and everything goes in it.
      let into = place;
      let at = placeFor;
      let open = guessing && !remembered;
      const groupName = grouping.name.trim() || defaultGroupName(source?.name);
      if (groupable && grouping.on) {
        const made = await createFolder({ name: groupName, parentId: place.nodeId });
        const group = { nodeId: made.nodeId, name: made.name };
        into = group;
        at = () => group;
        open = false;
      }
      const outcome = await picked.run(mode, { at, skip: mode === "sync" ? plan.skip : NONE_SKIPPED, open }, (done, total) => setRunning({ mode, done, total }));
      if (!outcome) {
        if (pending !== undefined) toast.dismiss(pending);
        return;
      }
      // Only a place the person chose is worth remembering: the rest is worked out each time.
      if (chosenPlace) writeStored(placeKey(sourceKey), chosenPlace);
      // Spectra had some of it already: the sheet stays and says where, so a second copy is a choice.
      if (outcome.already?.length && pending === undefined) {
        setAlready({ items: outcome.already, outcome, mode, into });
        return;
      }
      if (outcome.already?.length && pending !== undefined) {
        const one = outcome.already[0]!;
        toast(outcome.already.length === 1 ? `“${one.name}” is already in Spectra as ${one.title}${one.place ? ` in ${one.place}` : ""}.` : `${outcome.already.length} files were already in Spectra.`);
      }
      // A moment on the finished list, so what came in is seen arriving; a folder still coming in closes at once.
      if (outcome.added && !outcome.coming?.length) {
        setFinished(true);
        await new Promise((resolve) => setTimeout(resolve, DONE_PAUSE_MS));
      }
      conclude(outcome, mode, into, said);
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : "That didn't work. Try again.", said);
    } finally {
      setRunning(null);
      setFinished(false);
    }
  };

  const tint = source ? sourceTint(source) : "var(--text-secondary)";

  return (
    <DialogContent
      className={lockSource ? "add-sheet add-sheet--locked" : "add-sheet"}
      aria-describedby="add-sheet-hint"
      data-running={running ? "" : undefined}
      data-finished={finished ? "" : undefined}
      onEscapeKeyDown={(event) => running && event.preventDefault()}
      onInteractOutside={(event) => {
        // Google's picker opens over the sheet, outside it in the page: using it must not close the sheet. Nor must answering Setup beside it.
        if (running || rehearsal || (event.target instanceof Element && event.target.closest(".picker-dialog, .picker-dialog-bg"))) event.preventDefault();
      }}
    >
      <header className="add-sheet-head">
        <DialogTitle className="text-heading font-semibold">{lockSource && source ? `Bring in from ${source.name}` : "Add to your Library"}</DialogTitle>
        <DialogDescription id="add-sheet-hint" className="sr-only">
          Pick a source, tick what to add, then choose Copy or Sync.
        </DialogDescription>
      </header>

      {lockSource ? null : <nav className="add-sheet-sources" aria-label="Add from">
        <SourceButton
          active={sourceKey === ANYWHERE_KEY}
          glyph="search"
          tint="var(--text-secondary)"
          name="Find or choose"
          onClick={() => choose(ANYWHERE_KEY)}
        />
        <span className="add-sheet-sources-rule" aria-hidden />
        <SourceButton
          active={sourceKey === DEVICE_KEY}
          glyph="upload"
          tint="var(--text-secondary)"
          name="From this device"
          onClick={() => choose(DEVICE_KEY)}
        />
        {connected === undefined ? (
          <div data-life-ghost className="add-sheet-source-ghost" aria-hidden />
        ) : (
          sources.map((entry) => (
            <SourceButton
              key={entry.key}
              active={entry.key === sourceKey}
              glyph={entry.glyph}
              tint={sourceTint(entry)}
              name={entry.name}
              mark={<SyncStateMark cue={{ state: entry.state, why: entry.why }} />}
              onClick={() => choose(entry.key)}
            />
          ))
        )}
        <button
          type="button"
          className="add-sheet-connect"
          onClick={() => {
            // Connecting happens over this page, and the provider sends you back here.
            onClose();
            openConnectSheet({ ticked: ["files"] });
          }}
        >
          <span className="connected-tile connected-tile--empty" aria-hidden>
            <Icon name="add" size={13} />
          </span>
          Connect another
        </button>
      </nav>}

      <section
        className="add-sheet-browser"
        aria-label={sourceKey === ANYWHERE_KEY ? "Find or choose" : sourceKey === ONENOTE_KEY ? "OneNote" : source?.name ?? "From this device"}
        key={sourceKey}
      >
        {sourceKey === ANYWHERE_KEY ? (
          <AnywherePane
            sources={sources}
            onPicked={setPicked}
            onUpload={onUpload}
            onChoose={choose}
            onLeave={(go) => { onClose(); go(); }}
            onOpen={onOpen ? (target) => { onClose(); onOpen(target); } : undefined}
          />
        ) : sourceKey === DEVICE_KEY ? (
          <DevicePane onPicked={setPicked} onUpload={upload} />
        ) : sourceKey === ONENOTE_KEY ? (
          <div className="add-sheet-onenote">
            <OnenoteNotebooks
              onSaved={(said) => {
                onClose();
                toast.success(said, {
                  description: "Its pages come into your Library as whiteboards, a little at a time.",
                  action: { label: "See notebooks", onClick: () => router.push(`${DEVICES_HREF}?notebooks=1`) },
                });
              }}
            />
          </div>
        ) : source?.key === EXAMPLE_SOURCE.key ? (
          <ExamplePane onPicked={setPicked} />
        ) : !source ? (
          <p className="add-sheet-quiet">This isn&apos;t connected anymore.</p>
        ) : source.kind === "computer" ? (
          <ComputerPane source={source} cloudHere={sources.some((entry) => entry.kind === "microsoft")} onPicked={setPicked} onUpload={upload} onShow={(at) => { onClose(); onShow(at); }} />
        ) : source.kind === "notion" ? (
          <NotionPane source={source} onPicked={setPicked} />
        ) : source.kind === "microsoft" ? (
          <OneDrivePane source={source} onPicked={setPicked} />
        ) : (
          <DrivePane source={source} onPicked={setPicked} />
        )}
      </section>

      <div className="add-sheet-before">
      {already ? null : (
        <PlanStrip
          lines={lines}
          onOpen={onOpen ? (target) => { onClose(); onOpen(target); } : undefined}
        />
      )}
      {already ? (
        <AlreadyStrip
          items={already.items}
          added={already.outcome.added}
          busy={Boolean(running)}
          onOpen={onOpen ? (workId) => { onClose(); onOpen({ workId }); } : undefined}
          onAnyway={() => void bringAnyway()}
          onDone={() => { conclude(already.outcome, already.mode, already.into, {}); setAlready(null); }}
        />
      ) : groupable ? (
        <div className="add-sheet-group" data-on={grouping.on ? "" : undefined}>
          <label className="add-sheet-group-toggle">
            <input type="checkbox" checked={grouping.on} disabled={Boolean(running)} onChange={(event) => setGrouping((current) => ({ ...current, on: event.target.checked }))} />
            <span>Put them in one new folder</span>
          </label>
          {grouping.on ? (
            <input
              className="add-sheet-group-name"
              value={grouping.name}
              placeholder={defaultGroupName(source?.name)}
              aria-label="New folder name"
              maxLength={80}
              disabled={Boolean(running)}
              autoFocus
              onChange={(event) => setGrouping((current) => ({ ...current, name: event.target.value }))}
            />
          ) : null}
        </div>
      ) : null}
      </div>

      {/* A notebook is chosen and saved in its own pane: nothing to tick here. */}
      {sourceKey === ONENOTE_KEY ? null : <footer className="add-sheet-footer" data-ready={picked ? "true" : undefined} style={{ "--tile-tint": tint } as CSSProperties}>
        {running ? (
          <span
            className="add-sheet-progress"
            aria-hidden
            data-measured={running.total > 0 ? "" : undefined}
            style={{ "--add-progress": finished ? 1 : running.total > 0 ? running.done / running.total : 0 } as CSSProperties}
          />
        ) : null}
        <div className="add-sheet-route">
          <span className="add-sheet-what">{picked ? picked.summary : "Tick what to add"}</span>
          <RouteLine mode={running?.mode} />
          <PlaceButton place={place} places={places} onPick={(next) => setPlaceChoice((current) => ({ ...current, [sourceKey]: next }))} disabled={Boolean(running)} />
        </div>
        <div className="add-sheet-actions">
          {copyOnly ? (
            <ActionButton mode="copy" label="Add" primary running={running} disabled={!picked} onRun={run} />
          ) : (
            <>
              <ActionButton mode="copy" label="Copy" hint="A separate copy in Spectra" running={running} disabled={!picked?.modes.includes("copy")} onRun={run} />
              <span className="add-sheet-or">or</span>
              <ActionButton mode="sync" label="Sync" primary hint="Changes go both ways" running={running} disabled={!picked?.modes.includes("sync") || nothingToSync} onRun={run} />
            </>
          )}
        </div>
      </footer>}
    </DialogContent>
  );
}

/** Why things go where they go, when Spectra worked it out by what they are like, or when they go to more than one place. */
function placeLines(items: readonly PickedItem[], places: ReturnType<typeof placesOf>, guessed: ReadonlyMap<string, { name: string; like?: string }>): PlanLine[] {
  const known = items.filter((item) => guessed.has(item.id));
  if (!known.length) return [];
  if (places.length > 1) {
    const said = places.slice(0, 3).map(({ place, names }) => `${names.length === 1 ? `“${names[0]}”` : `${names.length} things`} in ${place.name}`);
    return [{ key: "places", kind: "place", text: `Each goes where it belongs: ${said.join(", ")}${places.length > 3 ? ` and ${places.length - 3} more places` : ""}.` }];
  }
  const like = guessed.get(known[0]!.id)?.like;
  return like ? [{ key: "places", kind: "place", text: `${known.length === 1 ? "It goes" : "They go"} in ${places[0]!.place.name}, with “${like}”.` }] : [];
}

/** "From Google Drive, 5 Dec": what a new folder of several picks is called unless renamed. */
function defaultGroupName(sourceName?: string) {
  const day = new Date().toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return sourceName ? `From ${sourceName}, ${day}` : `Added ${day}`;
}

/**
 * Files Spectra already had elsewhere, found by their bytes: where each is,
 * with Open, and Bring in anyway for a second copy on purpose.
 */
function AlreadyStrip({
  items,
  added,
  busy,
  onOpen,
  onAnyway,
  onDone,
}: {
  items: AlreadyHere[];
  added: number;
  busy: boolean;
  onOpen?: (workId: string) => void;
  onAnyway: () => void;
  onDone: () => void;
}) {
  const one = items.length === 1 ? items[0]! : null;
  return (
    <div className="add-sheet-already" role="status">
      <Icon name="copy" size={15} className="add-sheet-already-mark" />
      <div className="min-w-0 flex-1">
        <p className="add-sheet-already-lead">
          {one ? (
            <>“{one.name}” is already in Spectra as <strong>{one.title}</strong>{one.place ? <> in {one.place}</> : null}.</>
          ) : (
            <>{items.length} of these are already in Spectra.</>
          )}
          {added ? ` ${count(added, "other")} came in.` : ""}
        </p>
        {one ? null : (
          <ul className="add-sheet-already-list">
            {items.slice(0, 4).map((item) => (
              <li key={item.workId}>
                <span className="min-w-0 truncate">{item.name}</span>
                <span className="add-sheet-where">In {item.place ?? "your Library"}</span>
              </li>
            ))}
            {items.length > 4 ? <li className="add-sheet-quiet">and {items.length - 4} more</li> : null}
          </ul>
        )}
      </div>
      <div className="add-sheet-already-actions">
        {one && onOpen ? <Button variant="secondary" size="sm" disabled={busy} onClick={() => onOpen(one.workId)}>Open it</Button> : null}
        <Button variant="secondary" size="sm" disabled={busy} onClick={onAnyway}>
          {busy ? <Icon name="working" size={14} animate /> : null}
          Bring in anyway
        </Button>
        <Button variant="primary" size="sm" disabled={busy} onClick={onDone}>Done</Button>
      </div>
    </div>
  );
}

function SourceButton({
  active,
  glyph,
  tint,
  name,
  mark,
  onClick,
}: {
  active: boolean;
  glyph: IconName;
  tint: string;
  name: string;
  mark?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button type="button" className="add-sheet-source group" aria-current={active ? "true" : undefined} onClick={onClick}>
      <span aria-hidden className="connected-tile" style={{ "--tile-tint": tint } as CSSProperties}>
        <Icon name={glyph} size={13} />
      </span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {mark}
    </button>
  );
}

/** Where things go, chosen already; the place picker every "where does this go" moment shares changes it for all of them. */
function PlaceButton({ place, places, onPick, disabled }: { place: Place; places: ReturnType<typeof placesOf>; onPick: (place: Place) => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="add-sheet-place" disabled={disabled} aria-label={`Goes to ${place.name}. Change`}>
          <Icon name="folder" size={14} />
          <span key={place.name} className="add-sheet-place-name first-letter:uppercase">{place.name}</span>
          <Icon name="chevronDown" size={12} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" sideOffset={6} className="place-in-menu" layer="modal">
        {places.length > 1 ? (
          <ul className="add-sheet-places" aria-label="Where each goes">
            {places.map(({ place: at, names }) => (
              <li key={at.nodeId ?? "library"}>
                <span className="first-letter:uppercase">{at.name}</span>
                <span>{names.length > 2 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(", ")}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="px-2 pb-1 pt-1.5 text-micro text-[var(--text-tertiary)]">{places.length > 1 ? "Or put everything in" : "Add to"}</p>
        <div className="place-in-row">
          <button type="button" className="place-in-choice" onClick={() => { onPick({ nodeId: null, name: "your Library" }); setOpen(false); }}>
            <span className="min-w-0 truncate">Your Library</span>
          </button>
        </div>
        <ContainerRows
          parentId={null}
          depth={0}
          skip={new Set()}
          here={place.nodeId ? new Set([place.nodeId]) : undefined}
          onChoose={(node) => {
            onPick({ nodeId: node.nodeId, name: node.name });
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** The line between what is ticked and where it goes: still until pressed, then it flows (both ways for Sync). */
function RouteLine({ mode }: { mode?: Mode }) {
  return (
    <svg className="add-sheet-line" data-mode={mode} viewBox="0 0 48 12" width="48" height="12" aria-hidden>
      <path className="add-sheet-line-track" d="M2 6 H46" />
      <path className="add-sheet-line-flow" d="M2 6 H46" />
      <path className="add-sheet-line-head" d="M41 2.5 L46 6 L41 9.5" />
      <path className="add-sheet-line-tail" d="M7 2.5 L2 6 L7 9.5" />
    </svg>
  );
}

function ActionButton({
  mode,
  label,
  hint,
  primary,
  running,
  disabled,
  onRun,
}: {
  mode: Mode;
  label: string;
  hint?: string;
  primary?: boolean;
  running: { mode: Mode; done: number; total: number } | null;
  disabled: boolean;
  onRun: (mode: Mode) => void;
}) {
  const busy = running?.mode === mode;
  return (
    <div className="add-sheet-action" data-mode={mode}>
      <Button
        variant={primary ? "primary" : "secondary"}
        disabled={disabled || Boolean(running)}
        aria-busy={busy || undefined}
        onClick={() => onRun(mode)}
      >
        <Icon name={busy ? "working" : mode === "sync" ? "syncing" : "copy"} size={15} animate={busy} />
        {busy && running.total > 1
          ? `${running.done} of ${running.total}`
          : busy && running.total < 0 && running.done > 0
            ? `Brought in ${running.done}`
            : label}
      </Button>
      {hint ? <span className="add-sheet-hint">{hint}</span> : null}
    </div>
  );
}

/* ------------------------------------------------------------ Lists */

type Row = { id: string; name: string; glyph: IconName; detail?: string; inLibrary?: string; alsoOn?: string; onOpen?: () => void };

/** A tickable list: click a row to tick it; rows already in the Library show where and can't be ticked. */
function PickList({
  rows,
  ticked,
  onToggle,
  label,
}: {
  rows: Row[];
  ticked: ReadonlySet<string>;
  onToggle: (id: string) => void;
  label: string;
}) {
  return (
    <ul className="add-sheet-list" aria-label={label}>
      {rows.map((row) => {
        const on = ticked.has(row.id);
        return (
          <li key={row.id}>
            <button
              type="button"
              role="checkbox"
              aria-checked={row.inLibrary ? "mixed" : on}
              disabled={Boolean(row.inLibrary)}
              className="add-sheet-row"
              data-on={on ? "true" : undefined}
              onClick={() => onToggle(row.id)}
            >
              <span className="add-sheet-tick" aria-hidden>
                <svg viewBox="0 0 12 12" width="10" height="10"><path d="M2.5 6.2 L5 8.6 L9.5 3.4" /></svg>
              </span>
              <Icon name={row.glyph} size={15} className="shrink-0 text-[var(--text-tertiary)]" />
              <span className="min-w-0 flex-1 truncate">{row.name}</span>
              {row.inLibrary ? (
                <span className="add-sheet-where">In {row.inLibrary}</span>
              ) : row.alsoOn ? (
                <Tooltip label={`${row.alsoOn} already syncs this file from its OneDrive folder. Adding it here makes a second copy.`}>
                  <span className="add-sheet-where" data-tone="twin">Already on {row.alsoOn}</span>
                </Tooltip>
              ) : row.detail ? (
                <span className="add-sheet-detail">{row.detail}</span>
              ) : null}
            </button>
            {row.onOpen ? (
              <button type="button" className="add-sheet-row-open" aria-label={`Open ${row.name}`} title={`Open ${row.name}`} onClick={row.onOpen}>
                <Icon name="chevronRight" size={14} />
              </button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function useTicks(initial: Iterable<string> = []) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(initial));
  const toggle = (id: string) =>
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return { ticked, setTicked, toggle };
}

/** The example's files, to tick and try. */
function ExamplePane({ onPicked }: { onPicked: (picked: Picked | null) => void }) {
  const { ticked, toggle } = useTicks();
  useEffect(() => {
    const chosen = EXAMPLE_ROWS.filter((row) => ticked.has(row.id));
    const folders = chosen.filter((row) => row.glyph === "folder").length;
    onPicked(chosen.length ? { summary: pickedSummary([[folders, "folder"], [chosen.length - folders, "file"]]), count: chosen.length, modes: ["copy", "sync"], run: async () => null } : null);
  }, [onPicked, ticked]);
  return (
    <>
      <p className="add-sheet-quiet">An example, to try it with.</p>
      <PickList rows={EXAMPLE_ROWS} ticked={ticked} onToggle={toggle} label="An example" />
    </>
  );
}

/* ------------------------------------------------------------ This device */

/** A file read only when its turn comes (`read`) is one this computer's Spectra hands over. */
type Upload = { id: string; name: string; path: string; size?: number } & ({ file: File } | { read: () => Promise<File> });
/** A folder from this device is one thing to place, however many files are in it. */
const FOLDER_UPLOAD = "folder";

const sizeWord = (bytes: number) =>
  bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/**
 * Copies files into the place. A folder's files keep its shape: a Library
 * folder per folder, made once, under the place.
 */
function useUploadAll(onUpload: (file: File, parentNodeId: string | null) => Promise<string | null>) {
  const createFolder = useMutation(api.orgTree.createFolder);
  return async (uploads: Upload[], placeOf: (upload: Upload) => Place, progress: (done: number, total: number) => void) => {
    const place = uploads[0] ? placeOf(uploads[0]) : { nodeId: null, name: "your Library" };
    const folders = new Map<string, string | null>([["", place.nodeId]]);
    const folderFor = async (path: string): Promise<string | null> => {
      const dir = path.split("/").slice(0, -1).join("/");
      if (folders.has(dir)) return folders.get(dir)!;
      const parent = await folderFor(dir);
      const made = await createFolder({ name: dir.split("/").pop() || "Folder", parentId: parent });
      folders.set(dir, made.nodeId);
      return made.nodeId;
    };
    let done = 0;
    progress(0, uploads.length);
    // The folders first, one after another, so each is made once; then a few files at a time.
    // A folder keeps its shape in one place; a file on its own goes where it belongs.
    const parents: Array<string | null> = [];
    for (const upload of uploads) parents.push(upload.path.includes("/") ? await folderFor(upload.path) : placeOf(upload).nodeId);
    const works = await bringEach(uploads, async (upload, index) => {
      const file = "file" in upload ? upload.file : await upload.read().catch(() => null);
      const workId = file ? await onUpload(file, parents[index]!) : null;
      progress(++done, uploads.length);
      return workId;
    });
    const added = works.filter(Boolean).length;
    const missed = uploads.filter((_, index) => !works[index]).map((upload) => upload.name);
    const firstWork = works.find(Boolean);
    const top = uploads[0]?.path.includes("/") ? uploads[0].path.split("/")[0]! : null;
    const topId = top ? folders.get(top) : undefined;
    const first: AddedTarget | undefined = top && topId ? { nodeId: topId } : firstWork ? { workId: firstWork } : undefined;
    return { added, missed, first, place: top && topId ? { nodeId: topId, name: top } : place };
  };
}

function filesOf(list: FileList | null, folder: boolean): Upload[] {
  const { kept, left } = deviceFiles([...(list ?? [])]);
  if (left) toast.warning(leftOutWords(left));
  return kept
    .map((file, index) => ({
      id: `${index}:${file.name}:${file.size}`,
      name: file.name,
      size: file.size,
      file,
      path: folder ? (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name : file.name,
    }));
}

function DevicePane({
  onPicked,
  onUpload,
}: {
  onPicked: (picked: Picked | null) => void;
  onUpload: (file: File, parentNodeId: string | null) => Promise<string | null>;
}) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const { ticked, setTicked, toggle } = useTicks();
  const [over, setOver] = useState(false);
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const uploadAll = useUploadAll(onUpload);

  const take = (next: Upload[]) => {
    if (!next.length) return;
    setUploads(next);
    setTicked(new Set(next.map((upload) => upload.id)));
  };

  const chosen = uploads.filter((upload) => ticked.has(upload.id));
  const folders = new Set(chosen.map((upload) => upload.path.split("/").slice(0, -1).join("/")).filter(Boolean)).size;
  useEffect(() => {
    onPicked(
      chosen.length
        ? {
            summary: pickedSummary([[chosen.length, "file"], [folders ? 1 : 0, "folder"]]),
            count: folders ? 1 : chosen.length,
            modes: ["copy"],
            items: folders
              ? [{ id: FOLDER_UPLOAD, name: chosen[0]!.path.split("/")[0]!, folder: true }]
              : chosen.map((upload) => ({ id: upload.id, name: upload.name })),
            run: async (_mode, into, progress) => {
              return { ...(await uploadAll(chosen, (upload) => into.at(folders ? FOLDER_UPLOAD : upload.id), progress)), noun: "file" };
            },
          }
        : null,
    );
    // The pick is rebuilt only when what is ticked changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploads, ticked]);

  return (
    <div className="add-sheet-pane">
      <div
        className="add-sheet-drop"
        data-over={over ? "true" : undefined}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          take(filesOf(event.dataTransfer.files, false));
        }}
      >
        <DropDrawing />
        <p className="text-ui font-medium text-[var(--text-primary)]">Drop files here</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => filesRef.current?.click()}>Choose files</Button>
          <Button variant="ghost" size="sm" onClick={() => folderRef.current?.click()}>Choose a folder</Button>
        </div>
        <input ref={filesRef} type="file" multiple hidden onChange={(event) => take(filesOf(event.currentTarget.files, false))} />
        <input
          ref={folderRef}
          type="file"
          hidden
          {...({ webkitdirectory: "" } as Record<string, string>)}
          onChange={(event) => take(filesOf(event.currentTarget.files, true))}
        />
      </div>
      {uploads.length ? (
        <PickList
          label="Chosen files"
          rows={uploads.map((upload) => ({ id: upload.id, name: upload.path, glyph: "document", detail: sizeWord((upload.size ?? 0)) }))}
          ticked={ticked}
          onToggle={toggle}
        />
      ) : null}
    </div>
  );
}

/** An upload tray with a sheet rising into it: drawn, so it reads before any words. */
function DropDrawing() {
  return (
    <svg className="add-sheet-drop-drawing" viewBox="0 0 64 48" width="64" height="48" aria-hidden>
      <path className="add-sheet-drop-tray" d="M8 30 V40 a3 3 0 0 0 3 3 H53 a3 3 0 0 0 3 -3 V30" />
      <g className="add-sheet-drop-sheet">
        <path d="M24 6 H36 L42 12 V34 H24 Z" />
        <path d="M36 6 V12 H42" />
      </g>
    </svg>
  );
}

/* ------------------------------------------------------------ A computer */

type PickKind = "folder" | "files";

/** Said of a computer's folder when OneDrive is connected too: which way first is not something to worry about. */
const IN_ONEDRIVE: PlanLine = {
  key: "in-onedrive", kind: "join",
  text: "If it's in your OneDrive too, Spectra knows it's the same folder.",
  more: "What you already have from there stays one copy, whichever you add first.",
};

function ComputerPane({
  source,
  cloudHere,
  onPicked,
  onUpload,
  onShow,
}: {
  source: ConnectedSource;
  /** OneDrive is connected as well. */
  cloudHere: boolean;
  onPicked: (picked: Picked | null) => void;
  onUpload: (file: File, parentNodeId: string | null) => Promise<string | null>;
  onShow: (place: Place) => void;
}) {
  const data = useQuery(api.connections.source, { key: source.key }) as SourceData | null | undefined;
  const resolveDiscovery = useMutation(api.bridgeSync.resolveDiscovery);
  const bridge = useBridgeHealth();
  const convex = useConvex();
  const deviceId = source.key.slice("computer:".length);
  const knownHere = thisComputerId();
  const isThisComputer = knownHere === deviceId;
  const here = bridge.state === "connected" && isThisComputer;
  const [kind, setKind] = useState<PickKind | null>(null);
  const copyFilesRef = useRef<HTMLInputElement>(null);
  const copyFolderRef = useRef<HTMLInputElement>(null);
  const copyWaiter = useRef<((uploads: Upload[]) => void) | null>(null);
  const uploadAll = useUploadAll(onUpload);

  useEffect(() => {
    if (!kind || !here) return onPicked(null);
    onPicked({
      summary: kind === "folder" ? `A folder on ${source.name}` : `Files on ${source.name}`,
      count: 1,
      modes: ["copy", "sync"],
      ...(cloudHere && kind === "folder" ? { note: IN_ONEDRIVE } : {}),
      run: async (mode, into, progress) => {
        const place = into.at("");
        if (mode === "copy") {
          // The browser's own picker opens now, inside the press.
          const chosen = new Promise<Upload[]>((resolve) => (copyWaiter.current = resolve));
          (kind === "folder" ? copyFolderRef : copyFilesRef).current?.click();
          const uploads = await chosen;
          if (!uploads.length) return null;
          return { ...(await uploadAll(uploads, () => place, progress)), noun: "file" };
        }
        toast(kind === "folder" ? "Choose the folder in the window that opened on this computer." : "Choose the files in the window that opened on this computer.");
        const outcome = await runLocalDeviceAction({ action: kind === "folder" ? "add_folder" : "add_files" });
        if (outcome.status === "failed") throw new Error(outcome.message);
        if (outcome.status !== "completed") return null;
        if (kind === "folder") {
          const chosen = outcome.data as { grantId: string; relativePath?: string; already?: boolean } | undefined;
          if (!chosen || chosen.already) return { added: 0, noun: "folder", note: outcome.message };
          // Its name is only known once it is picked: then it goes where it belongs, unless it joined a folder that is here.
          if (place.nodeId || into.open) void placeWhenSynced(convex, [{ grantId: chosen.grantId, relativePath: chosen.relativePath ?? "" }], place.nodeId);
          return { added: 1, noun: "folder", note: "Its files appear as they arrive." };
        }
        const files = outcome.data as BridgeFilesSelected | undefined;
        const chosen: BridgeFile[] = files ? [...files.added, ...files.existing] : [];
        if ((place.nodeId || into.open) && chosen.length) {
          const fresh = new Set(files?.added ?? []);
          void placeWhenSynced(convex, chosen, place.nodeId, { isNew: (file) => fresh.has(file) });
        }
        return { added: chosen.length, noun: "file" };
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, here, source.key, cloudHere]);

  const fresh = data?.fresh ?? [];
  const addFresh = async (ids: string[]) => {
    await resolveDiscovery({ requestIds: ids as Id<"syncDiscoveryRequests">[], action: "approve" });
    toast.success(ids.length === 1 ? "Adding it to your Library." : `Adding ${ids.length} files to your Library.`);
  };

  return (
    <div className="add-sheet-pane">
      {here ? (
        <div className="add-sheet-choices" role="radiogroup" aria-label={`Pick on ${source.name}`}>
          <ChoiceTile on={kind === "folder"} glyph="folder" title="A folder" detail="Everything in it, and what you add later" onClick={() => setKind(kind === "folder" ? null : "folder")} />
          <ChoiceTile on={kind === "files"} glyph="document" title="Some files" detail="Just the ones you pick" onClick={() => setKind(kind === "files" ? null : "files")} />
          <input ref={copyFilesRef} type="file" multiple hidden onChange={(event) => { copyWaiter.current?.(filesOf(event.currentTarget.files, false)); event.currentTarget.value = ""; }} />
          <input
            ref={copyFolderRef}
            type="file"
            hidden
            {...({ webkitdirectory: "" } as Record<string, string>)}
            onChange={(event) => { copyWaiter.current?.(filesOf(event.currentTarget.files, true)); event.currentTarget.value = ""; }}
          />
        </div>
      ) : (
        <div className="add-sheet-elsewhere">
          <span className="connected-tile" style={{ "--tile-tint": SOURCE_TINT.computer } as CSSProperties} aria-hidden>
            <Icon name="computer" size={13} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-ui font-medium text-[var(--text-primary)]">
              {isThisComputer ? "Open Spectra for desktop to pick folders here" : `Pick new folders on ${source.name} itself`}
            </p>
            <p className="add-sheet-quiet">
              {isThisComputer ? "It isn't running on this computer right now." : "Open Spectra there and press Add."}
            </p>
          </div>
          {isThisComputer || knownHere === null ? (
            <Button variant="secondary" size="sm" asChild>
              <Link href={`${DEVICES_HREF}?connect=1`}>{isThisComputer ? "Open Devices" : "This is it"}</Link>
            </Button>
          ) : null}
        </div>
      )}

      {fresh.length ? (
        <div className="add-sheet-block">
          <div className="add-sheet-block-head">
            <h3>New in your synced folders</h3>
            {fresh.length > 1 ? <Button variant="ghost" size="sm" onClick={() => void addFresh(fresh.map((item) => item.id))}>Add all</Button> : null}
          </div>
          <ul className="add-sheet-list">
            {fresh.map((item) => (
              <li key={item.id} className="add-sheet-row add-sheet-row--static">
                <Icon name="document" size={15} className="shrink-0 text-[var(--text-tertiary)]" />
                <span className="min-w-0 flex-1 truncate">{item.name}</span>
                <span className="add-sheet-detail">{item.where}</span>
                <Button variant="secondary" size="sm" onClick={() => void addFresh([item.id])}>Add</Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {data?.folders.length ? (
        <div className="add-sheet-block">
          <div className="add-sheet-block-head"><h3>Already syncing</h3></div>
          <ul className="add-sheet-list">
            {data.folders.map((folder) => (
              <li key={folder.id}>
                <button type="button" className="add-sheet-row" onClick={() => onShow({ nodeId: folder.nodeId, name: folder.name })}>
                  <Icon name="folder" size={15} className="shrink-0 text-[var(--text-tertiary)]" />
                  <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                  <span className="add-sheet-where">In {folder.place === "Library" ? "your Library" : folder.place}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : data === undefined ? (
        <div data-life-ghost className="add-sheet-ghost" aria-hidden />
      ) : null}
    </div>
  );
}

function ChoiceTile({ on, glyph, title, detail, onClick }: { on: boolean; glyph: IconName; title: string; detail: string; onClick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={on} className="add-sheet-choice" data-on={on ? "true" : undefined} onClick={onClick}>
      <span className="add-sheet-choice-glyph" aria-hidden>
        <Icon name={glyph} size={22} />
      </span>
      <span className="text-ui font-medium text-[var(--text-primary)]">{title}</span>
      <span className="add-sheet-quiet">{detail}</span>
    </button>
  );
}

/* ------------------------------------------------------------ Accounts */

/** Where each already-synced thing sits, by work. */
function placesByWork(data: SourceData | null | undefined) {
  const places = new Map<string, string>();
  for (const group of data?.library ?? []) for (const item of group.items) places.set(item.workId, group.placeName);
  return places;
}

function useLinked(source: ConnectedSource) {
  const data = useQuery(api.connections.source, { key: source.key }) as SourceData | null | undefined;
  return useMemo(() => {
    const places = placesByWork(data);
    const linked = new Map<string, string>();
    for (const link of data?.linked ?? []) linked.set(link.externalId, places.get(link.workId) ?? "your Library");
    return linked;
  }, [data]);
}

const connectionIdOf = (source: ConnectedSource) => source.key.slice("cloud:".length);

/** Brings each in turn; one that fails is named in `missed` and the rest still come. */
async function each<T extends { name: string }>(items: T[], progress: (done: number, total: number) => void, step: (item: T) => Promise<number>) {
  let added = 0;
  const missed: string[] = [];
  progress(0, items.length);
  for (const [index, item] of items.entries()) {
    try {
      added += await step(item);
    } catch (error) {
      if (items.length === 1) throw error;
      missed.push(item.name);
    }
    progress(index + 1, items.length);
  }
  return { added, missed };
}

/** What did not come in, said once after the rest. */
/**
 * A folder whose walk has started: a synced one goes on from its row on the
 * server; a copy's walk is kept in this browser until it is done.
 */
function handOffFolder(provider: "microsoft" | "google", connectionId: string, title: string, made: FolderRound) {
  if (!made.walk) return;
  importJobs.add({ id: newJobId(), kind: "folder", provider, connectionId, walk: made.walk, title, folderNodeId: made.folderNodeId });
}

function missedNote(missed: string[] | undefined) {
  if (!missed?.length) return undefined;
  return missed.length === 1 ? `“${missed[0]}” couldn't be added. Try it again on its own.` : `${missed.length} couldn't be added: ${missed.join(", ")}.`;
}

/** A OneDrive file Spectra already has elsewhere: said, with a way to bring it in anyway. */
function alreadyOf(found: AlreadyIn[] | undefined, again: () => Promise<{ workId?: string }>): AlreadyHere[] {
  return (found ?? []).map((entry) => ({ ...entry, again: async () => (await again()).workId }));
}

/* ------------------------------------------------------------ Anywhere */

/**
 * Where the Add sheet starts (01-map, "New and Add"): a name typed once is
 * looked for in every connected account, on this computer and in its OneNote,
 * all at once; or the person says where the thing is kept and the sheet opens there, by the route that suits it
 * (Microsoft before a computer for OneDrive; a computer for OneNote).
 */
type Hit =
  | { key: string; source: ConnectedSource; provider: "microsoft"; name: string; item: OneDriveHit }
  | { key: string; source: ConnectedSource; provider: "google"; name: string; item: DrivePick }
  | { key: string; source: ConnectedSource; provider: "notion"; name: string; item: NotionPageChoice }
  | { key: string; source: ConnectedSource; provider: "computer"; name: string; item: BridgeFound & { id: string } }
  | { key: string; source: ConnectedSource; provider: "onenote"; name: string; item: NoteHit };
type HereHit = Extract<Hit, { provider: "computer" | "onenote" }>;
type CloudHit = Exclude<Hit, HereHit>;
const isHere = (hit: Hit): hit is HereHit => hit.provider === "computer" || hit.provider === "onenote";
const isFolder = (hit: Hit) => hit.provider !== "notion" && Boolean(hit.item.folder);

type Found = { state: "looking" } | { state: "failed"; why: string } | { state: "done"; hits: Hit[] };

const FIND_MIN = 2;

function AnywherePane({
  sources,
  onPicked,
  onUpload,
  onChoose,
  onLeave,
  onOpen,
}: {
  sources: ConnectedSource[];
  onPicked: (picked: Picked | null) => void;
  /** Left out where files can't be copied in from here: only what syncs is offered then. */
  onUpload?: (file: File, parentNodeId: string | null) => Promise<string | null>;
  onChoose: (key: string) => void;
  /** Somewhere outside the sheet: Connect, or the computers page. */
  onLeave: (go: () => void) => void;
  onOpen?: (target: AddedTarget) => void;
}) {
  const [query, setQuery] = useState("");
  const term = query.trim();
  const searchable = useMemo(() => sources.filter((source) => source.kind !== "computer"), [sources]);
  const convex = useConvex();
  const uploadAll = useUploadAll(onUpload ?? NO_UPLOAD);
  const canCopy = Boolean(onUpload);
  const [found, setFound] = useState<Record<string, Found>>({});
  const known = useRef(new Map<string, Hit>());
  const { ticked, setTicked, toggle } = useTicks();
  const asked = useRef(0);
  const inSpectra = useQuery(api.orgTree.search, term.length >= FIND_MIN ? { term, limit: 6 } : "skip");
  // Google accounts Spectra may only search through what was picked before: Drive's own window looks everywhere.
  const [narrowDrive, setNarrowDrive] = useState<ReadonlySet<string>>(new Set());
  const googleKeys = searchable.filter((source) => source.kind === "google").map((source) => source.key).join("|");
  useEffect(() => {
    let live = true;
    for (const source of searchable.filter((entry) => entry.kind === "google"))
      void driveAccess(connectionIdOf(source))
        .then((access) => {
          if (live && access.picker && !access.allowed) setNarrowDrive((current) => new Set([...current, source.key]));
        })
        .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleKeys]);
  // This computer, when the page is on it. A cloud drive's folder here is left to its account when that is connected.
  const bridge = useBridgeHealth();
  const thisId = thisComputerId();
  const computer = sources.find((source) => source.key === `computer:${thisId}`);
  const covered = useMemo(
    () => [...new Set(searchable.flatMap((source) =>
      source.kind === "microsoft" ? [source.personal ? "onedrive/personal" : "onedrive/work"] : source.kind === "google" && !narrowDrive.has(source.key) ? ["google"] : []))],
    [narrowDrive, searchable],
  );
  const reachable = Boolean(computer) && bridge.state === "connected";
  const here = useFoundHere(term.length >= FIND_MIN ? term : "", reachable, covered);
  const notes = useNotesHere(reachable);
  const hereHits = useMemo<Hit[]>(
    () => (computer && here.found.state === "done" ? here.found.hits.filter((item) => canCopy || item.syncs).map((item) => ({ key: `here|${item.handle}`, source: computer, provider: "computer" as const, name: item.name, item: { ...item, id: item.handle } })) : []),
    [canCopy, computer, here.found],
  );
  const noteHits = useMemo<Hit[]>(
    () => (computer && notes.found.state === "done" && term.length >= FIND_MIN ? matchNotes(notes.found.hits, term).map((item) => ({ key: `note|${item.id}`, source: computer, provider: "onenote" as const, name: item.name, item })) : []),
    [computer, notes.found, term],
  );
  for (const hit of [...hereHits, ...noteHits]) known.current.set(hit.key, hit);
  const [lookingWider, setLookingWider] = useState<string | null>(null);
  /** Drive's own window, already searching for the words: what is picked there joins the matches, ticked. */
  const lookWider = async (source: ConnectedSource) => {
    setLookingWider(source.key);
    try {
      const picks = await pickDriveItems(connectionIdOf(source), term);
      if (!picks.length) return;
      const hits: Hit[] = picks.map((item) => ({ key: `${source.key}|${item.id}`, source, provider: "google" as const, name: item.name, item }));
      for (const hit of hits) known.current.set(hit.key, hit);
      setFound((current) => {
        const prior = current[source.key];
        const had = prior?.state === "done" ? prior.hits : [];
        const seen = new Set(had.map((hit) => hit.key));
        return { ...current, [source.key]: { state: "done", hits: [...had, ...hits.filter((hit) => !seen.has(hit.key))] } };
      });
      setTicked((current) => new Set([...current, ...hits.map((hit) => hit.key)]));
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : "Google Drive didn't open. Try again.");
    } finally {
      setLookingWider(null);
    }
  };

  useEffect(() => {
    if (term.length < FIND_MIN) {
      setFound({});
      return;
    }
    const ask = ++asked.current;
    const timer = setTimeout(() => {
      setFound(Object.fromEntries(searchable.map((source) => [source.key, { state: "looking" } as Found])));
      for (const source of searchable) {
        const connectionId = connectionIdOf(source);
        const hits: Promise<Hit[]> =
          source.kind === "microsoft"
            ? searchOneDrive(connectionId, term).then((items) => items.map((item) => ({ key: `${source.key}|${item.id}`, source, provider: "microsoft" as const, name: item.name, item })))
            : source.kind === "google"
              ? searchDrive(connectionId, term).then((items) => items.map((item) => ({ key: `${source.key}|${item.id}`, source, provider: "google" as const, name: item.name, item })))
              : searchNotionPages(connectionId, term).then((answer) => answer.pages.map((item) => ({ key: `${source.key}|${item.id}`, source, provider: "notion" as const, name: item.title || "Untitled", item })));
        hits
          .then((list) => {
            if (ask !== asked.current) return;
            for (const hit of list) known.current.set(hit.key, hit);
            setFound((current) => ({ ...current, [source.key]: { state: "done", hits: list } }));
          })
          .catch((error: unknown) => {
            if (ask !== asked.current) return;
            setFound((current) => ({ ...current, [source.key]: { state: "failed", why: error instanceof Error ? error.message : "It didn't answer. Try again." } }));
          });
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [searchable, term]);

  // What is ticked stays ticked while the words change, so several searches can fill one Add.
  useEffect(() => {
    const chosen = [...ticked].flatMap((key) => (known.current.get(key) ? [known.current.get(key)!] : []));
    if (!chosen.length) return onPicked(null);
    const folders = chosen.filter(isFolder);
    const pages = chosen.filter((hit) => hit.provider === "notion" || hit.provider === "onenote");
    const files = chosen.length - folders.length - pages.length;
    const cloud = chosen.filter((hit): hit is CloudHit => !isHere(hit));
    // A notebook only syncs; a PDF from this computer only comes in as a copy, whatever the rest does.
    const modes: Mode[] = chosen.some((hit) => hit.provider === "onenote") || (!canCopy && chosen.some(isHere))
      ? ["sync"]
      : chosen.every((hit) => hit.provider === "computer" && !hit.item.syncs) ? ["copy"] : ["copy", "sync"];
    onPicked({
      summary: pickedSummary([[files, "file"], [pages.length, "page"], [folders.length, "folder"]]),
      count: chosen.length,
      modes,
      background: cloud.some(isFolder) || cloud.filter((hit) => hit.provider === "notion").length > 1,
      items: chosen.map((hit) => ({
        id: hit.key, name: hit.name, folder: isFolder(hit),
        ...(hit.provider === "microsoft" && hit.item.path ? { path: hit.item.path } : {}),
        ...(hit.provider === "computer" ? { path: hit.item.within.join("/") } : hit.provider === "onenote" ? { path: hit.item.within } : {}),
        ...(isHere(hit) ? {} : { from: { provider: hit.provider, connectionId: connectionIdOf(hit.source), externalId: hit.item.id } }),
      })),
      run: async (mode, into, progress) => {
        let first: AddedTarget | undefined;
        const coming: string[] = [];
        const already: AlreadyHere[] = [];
        const copy = mode === "copy";
        const wanted = chosen.filter((hit) => !into.skip.has(hit.key));
        const notesIn = wanted.flatMap((hit) => (hit.provider === "onenote" ? [hit.item] : []));
        if (notesIn.length) await syncNotes(notesIn);
        const { added, missed } = await each(wanted.filter((hit) => hit.provider !== "onenote"), progress, async (hit) => {
          if (hit.provider === "computer") {
            const place = into.at(hit.key);
            if (mode === "sync" && hit.item.syncs) {
              const synced = await addFoundOnBridge(hit.item.handle);
              if (place.nodeId || into.open) void placeWhenSynced(convex, [synced], place.nodeId);
              return 1;
            }
            const files = hit.item.folder ? (await filesFoundOnBridge(hit.item.handle)).files : [{ handle: hit.item.handle, path: "" }];
            const uploads: Upload[] = files.map((file) => {
              const name = file.path.split("/").at(-1) || hit.name;
              return { id: file.handle, name, path: hit.item.folder ? `${hit.name}/${file.path}` : name, read: () => readFoundOnBridge(file.handle, name) };
            });
            if (!uploads.length) throw new Error("Nothing in it that Spectra can take.");
            const came = await uploadAll(uploads, () => place, () => undefined);
            if (came.first) first ??= came.first;
            if (!came.added) throw new Error("It didn't come in.");
            return came.added;
          }
          const place = into.at(hit.key);
          const connectionId = connectionIdOf(hit.source);
          if (hit.provider === "notion") {
            const made = await notionTreeRound({ connectionId, pageId: hit.item.id, parentNodeId: place.nodeId, copy, start: true });
            if (made.next) {
              importJobs.add({
                id: newJobId(), kind: "notion", connectionId, pageId: hit.item.id, copy, title: hit.name, folderNodeId: made.folderNodeId,
                next: { queue: made.next, sourceMountId: made.sourceMountId, ...(made.rootNodeId ? { rootNodeId: made.rootNodeId } : {}) },
              });
              coming.push(hit.name);
            }
            if (made.folderNodeId) first ??= { nodeId: made.folderNodeId };
            else if (made.workId) first ??= { workId: made.workId };
            return made.added;
          }
          if (hit.item.folder) {
            const start = hit.provider === "microsoft" ? importOneDriveFolder : importDriveFolder;
            const made = await start({ connectionId, folderId: hit.item.id, parentNodeId: place.nodeId, copy });
            if (made.folderNodeId) first ??= { nodeId: made.folderNodeId };
            handOffFolder(hit.provider, connectionId, hit.name, made);
            coming.push(hit.name);
            return 0;
          }
          const input = { provider: hit.provider, connectionId, externalId: hit.item.id, parentNodeId: place.nodeId, copy };
          const made = await importCloud(input);
          if (made.already?.length) {
            already.push(...alreadyOf(made.already, () => importCloud({ ...input, force: true })));
            return 0;
          }
          if (made.workId) first ??= { workId: made.workId };
          return made.workId ? 1 : 0;
        });
        return {
          added: added + notesIn.length, missed, noun: notesIn.length ? (added ? "thing" : "page") : "file", first, coming, already,
          ...(notesIn.length ? { note: "OneNote pages come in as whiteboards, a little at a time." } : {}),
        };
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticked]);

  const libraryHits = (inSpectra?.results ?? []).filter((node) => node.kind === "work" || node.kind === "folder");
  const looking = term.length >= FIND_MIN;
  const nothing =
    looking &&
    inSpectra !== undefined &&
    !libraryHits.length &&
    !narrowDrive.size &&
    !hereHits.length && !noteHits.length && here.found.state !== "looking" && here.found.state !== "ask" && notes.found.state !== "looking" && notes.found.state !== "closed" &&
    searchable.every((source) => found[source.key]?.state === "done" && !(found[source.key] as { hits: Hit[] }).hits.length);

  return (
    <div className="add-sheet-pane add-anywhere">
      <SearchField
        label={searchable.length || reachable ? `Find by name ${wordsFor(searchable, reachable)}` : "Find by name in your Library"}
        value={query}
        onChange={setQuery}
        autoFocus
      />
      {!looking ? (
        <>
          {computer ? <HereGroup title="Changed lately on this computer" source={computer} here={here} hits={hereHits.slice(0, LATELY)} ticked={ticked} onToggle={toggle} quiet /> : null}
          <WhereList sources={sources} onChoose={onChoose} onLeave={onLeave} />
        </>
      ) : (
        <div className="add-anywhere-results" aria-live="polite">
          {computer ? <HereGroup title="This computer" source={computer} here={here} hits={hereHits} ticked={ticked} onToggle={toggle} /> : null}
          {computer && notes.found.state !== "off" && (noteHits.length || notes.found.state !== "done") ? (
            <section className="add-anywhere-group" aria-label="OneNote" aria-busy={notes.found.state === "looking" || undefined}>
              <h3 className="add-anywhere-head">
                <Icon name="onenote" size={14} style={{ color: "var(--hue-violet)" }} />
                <span className="min-w-0 truncate">OneNote</span>
                <span className="add-anywhere-note">{notes.found.state === "looking" ? "Looking…" : notes.found.state === "closed" ? "" : count(noteHits.length, "match", "matches")}</span>
              </h3>
              {notes.found.state === "closed" ? (
                <button type="button" className="add-anywhere-wider" onClick={notes.open}>
                  <Icon name="search" size={14} />
                  <span className="min-w-0 truncate">Open OneNote to search your notebooks</span>
                </button>
              ) : (
                <PickList
                  label="OneNote matches"
                  rows={noteHits.flatMap((hit) => (hit.provider === "onenote" ? [{ id: hit.key, name: hit.name, glyph: hitGlyph(hit), inLibrary: hit.item.synced ? "sync already" : undefined, detail: hit.item.within || "Notebook" }] : []))}
                  ticked={ticked}
                  onToggle={toggle}
                />
              )}
            </section>
          ) : null}
          {searchable.map((source) => (
            <HitGroup
              key={source.key}
              source={source}
              found={found[source.key]}
              ticked={ticked}
              onToggle={toggle}
              wider={narrowDrive.has(source.key) ? { term, busy: lookingWider === source.key, open: () => void lookWider(source) } : undefined}
            />
          ))}
          {libraryHits.length ? (
            <section className="add-anywhere-group" aria-label="Already in Spectra">
              <h3 className="add-anywhere-head">
                <Icon name="library" size={14} className="text-[var(--text-tertiary)]" />
                <span className="min-w-0 truncate">Already in Spectra</span>
              </h3>
              <ul className="add-sheet-list">
                {libraryHits.map((node) => (
                  <li key={node.nodeId}>
                    <button
                      type="button"
                      className="add-sheet-row add-anywhere-have"
                      disabled={!onOpen}
                      onClick={() => {
                        if (!onOpen) return;
                        onOpen(node.kind === "work" && node.sourceId ? { workId: node.sourceId } : { nodeId: String(node.nodeId) });
                      }}
                    >
                      <Icon name={node.kind === "folder" ? "folder" : "document"} size={15} className="shrink-0 text-[var(--text-tertiary)]" />
                      <span className="min-w-0 flex-1 truncate">{node.name}</span>
                      <span className="add-sheet-where">In {node.parentPath.at(-1) ?? "your Library"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {nothing ? (
            <p className="add-sheet-quiet add-anywhere-none">
              Nothing called “{term}”.{" "}
              <button type="button" className="add-anywhere-link" onClick={() => setQuery("")}>
                Say where it is instead
              </button>
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** How many of the documents changed last are offered before anything is typed. */
const LATELY = 6;

function wordsFor(sources: ConnectedSource[], here: boolean) {
  const names = namesOf(sources);
  return !here ? `in ${names}` : names ? `on this computer, in ${names}` : "on this computer";
}

/** This computer's own answers. Until the person has said yes on it, one row asks. */
function HereGroup({
  title,
  source,
  here,
  hits,
  ticked,
  onToggle,
  quiet = false,
}: {
  title: string;
  source: ConnectedSource;
  here: ReturnType<typeof useFoundHere>;
  hits: Hit[];
  ticked: ReadonlySet<string>;
  onToggle: (key: string) => void;
  /** Before anything is typed: it only shows when it has something. */
  quiet?: boolean;
}) {
  const { found } = here;
  if (found.state === "off" || (quiet && found.state !== "ask" && !hits.length)) return null;
  const note = found.state === "looking" || (found.state === "done" && found.more) ? "Looking…" : found.state === "failed" ? found.why : quiet || found.state === "ask" ? "" : count(hits.length, "match", "matches");
  if (!quiet && found.state === "done" && !found.more && !hits.length) return null;
  return (
    <section className="add-anywhere-group" aria-label={title} aria-busy={found.state === "looking" || undefined}>
      <h3 className="add-anywhere-head">
        <Icon name="computer" size={14} style={{ color: sourceTint(source) }} />
        <span className="min-w-0 truncate">{found.state === "ask" ? "This computer" : title}</span>
        <span className="add-anywhere-note" data-tone={found.state === "failed" ? "problem" : undefined}>{note}</span>
      </h3>
      {found.state === "ask" ? (
        <button type="button" className="add-anywhere-wider" onClick={() => void here.allow()} disabled={here.asking}>
          <Icon name={here.asking ? "syncing" : "search"} size={14} animate={here.asking} />
          <span className="min-w-0 truncate">{here.asking ? "Answer in the window that opened" : "Search the files on this computer too"}</span>
        </button>
      ) : hits.length ? (
        <PickList
          label={title}
          rows={hits.flatMap((hit) => (hit.provider === "computer" ? [{ id: hit.key, name: hit.name, glyph: hitGlyph(hit), inLibrary: hit.item.grantId ? "sync already" : undefined, detail: hit.item.within.slice(-2).join(" › ") }] : []))}
          ticked={ticked}
          onToggle={onToggle}
        />
      ) : null}
    </section>
  );
}

/** "OneDrive, Google Drive and Notion": what a search looks through. */
function namesOf(sources: ConnectedSource[]) {
  const names = [...new Set(sources.map((source) => PLACE_NAME[source.kind]))];
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] ?? "";
}

const PLACE_NAME: Record<ConnectedSource["kind"], string> = { microsoft: "OneDrive", google: "Google Drive", notion: "Notion", computer: "your computers" };

/** One account's answers: tickable, with where each sits; one already in Spectra says where instead. */
function HitGroup({
  source,
  found,
  ticked,
  onToggle,
  wider,
}: {
  source: ConnectedSource;
  found: Found | undefined;
  ticked: ReadonlySet<string>;
  onToggle: (key: string) => void;
  /** Google, when Spectra sees only what was picked before: Drive's own window searches the rest. */
  wider?: { term: string; busy: boolean; open: () => void };
}) {
  const linked = useLinked(source);
  const widerRow = wider ? (
    <button
      type="button"
      className="add-anywhere-wider"
      onClick={wider.open}
      disabled={wider.busy}
      title="Spectra sees only the Drive files you've picked before. Google's own window searches all of your Drive."
    >
      <Icon name={wider.busy ? "syncing" : "search"} size={14} animate={wider.busy} />
      <span className="min-w-0 truncate">Search all of Google Drive for “{wider.term}”</span>
    </button>
  ) : null;
  if (!found || found.state === "looking") {
    return (
      <section className="add-anywhere-group" aria-busy="true" aria-label={`${PLACE_NAME[source.kind]}, ${source.name}`}>
        <GroupHead source={source} note="Looking…" />
      </section>
    );
  }
  if (found.state === "failed") {
    return (
      <section className="add-anywhere-group" aria-label={`${PLACE_NAME[source.kind]}, ${source.name}`}>
        <GroupHead source={source} note={found.why} tone="problem" />
      </section>
    );
  }
  if (!found.hits.length) {
    if (!widerRow) return null;
    return (
      <section className="add-anywhere-group" aria-label={`${PLACE_NAME[source.kind]}, ${source.name}`}>
        <GroupHead source={source} note="Nothing picked before matches" />
        {widerRow}
      </section>
    );
  }
  return (
    <section className="add-anywhere-group" aria-label={`${PLACE_NAME[source.kind]}, ${source.name}`}>
      <GroupHead source={source} note={count(found.hits.length, "match", "matches")} />
      <PickList
        label={`${PLACE_NAME[source.kind]} matches`}
        rows={found.hits.map((hit) => ({
          id: hit.key,
          name: hit.name,
          glyph: hitGlyph(hit),
          inLibrary: linked.get(hit.item.id) ?? (hit.provider === "notion" ? linked.get(hit.item.id.replace(/-/g, "").toLowerCase()) : undefined),
          detail: hit.provider === "microsoft" ? hit.item.path : hit.provider !== "notion" && hit.item.folder ? "Folder" : undefined,
        }))}
        ticked={ticked}
        onToggle={onToggle}
      />
      {widerRow}
    </section>
  );
}

function GroupHead({ source, note, tone }: { source: ConnectedSource; note: string; tone?: "problem" }) {
  return (
    <h3 className="add-anywhere-head">
      <Icon name={source.kind === "microsoft" ? "onedrive" : source.kind === "google" ? "drive" : source.glyph} size={14} style={{ color: sourceTint(source) }} />
      <span className="min-w-0 truncate">
        {PLACE_NAME[source.kind]}
        <span className="add-anywhere-account">{source.name}</span>
      </span>
      <span className="add-anywhere-note" data-tone={tone}>{note}</span>
    </h3>
  );
}

function hitGlyph(hit: Hit): IconName {
  if (hit.provider === "notion") return "notion";
  if (hit.provider === "onenote") return "onenote";
  if (hit.item.folder) return "folder";
  if (hit.provider === "computer") return fileGlyph(hit.name);
  if (hit.provider === "google") return driveGlyph(hit.item);
  return hit.item.kind === "onedrive_xlsx" ? "excel" : hit.item.kind === "onedrive_pptx" ? "powerpoint" : "word";
}

const FILE_GLYPH: Record<string, IconName> = { docx: "word", doc: "word", dotx: "word", xlsx: "excel", xls: "excel", csv: "excel", pptx: "powerpoint", ppt: "powerpoint", ppsx: "powerpoint", pdf: "pdf", png: "image", jpg: "image", jpeg: "image", heic: "image", webp: "image", gif: "image" };
const fileGlyph = (name: string): IconName => FILE_GLYPH[name.split(".").at(-1)?.toLowerCase() ?? ""] ?? "document";

type Spot = { id: string; name: string; glyph: IconName; tint?: string; route: string; act: () => void; also?: { label: string; act: () => void } };

/**
 * "Where is it?": each place a thing can be kept, with the route it comes by.
 * A place with no route yet says how to get one.
 */
function WhereList({ sources, onChoose, onLeave }: { sources: ConnectedSource[]; onChoose: (key: string) => void; onLeave: (go: () => void) => void }) {
  const router = useRouter();
  const of = (kind: ConnectedSource["kind"]) => sources.filter((source) => source.kind === kind);
  const computers = of("computer");
  const here = thisComputerId();
  const connect = (provider: "microsoft" | "google" | "notion") => () => onLeave(() => openConnectSheet({ provider, ticked: ["files"] }));
  const account = (kind: "microsoft" | "google" | "notion", name: string, glyph: IconName, provider: string): Spot[] =>
    of(kind).length
      ? of(kind).map((source) => ({ id: source.key, name, glyph, tint: sourceTint(source), route: source.name, act: () => onChoose(source.key) }))
      : [{
          id: kind, name, glyph, tint: SOURCE_TINT[kind], route: `Connect ${provider}`, act: connect(kind),
          // OneDrive kept on a computer can come that way until Microsoft is connected.
          ...(kind === "microsoft" && computers[0] ? { also: { label: `Or from its folder on ${computers[0].name}`, act: () => onChoose(computers[0]!.key) } } : {}),
        }];
  const spots: Spot[] = [
    ...account("microsoft", "OneDrive", "onedrive", "Microsoft"),
    ...account("google", "Google Drive", "drive", "Google"),
    ...account("notion", "Notion", "notion", "Notion"),
    // OneNote is read on the computer it is open on: its notebooks are picked here when that is this one.
    computers.some((source) => source.key === `computer:${here}`)
      ? { id: "onenote", name: "A OneNote notebook", glyph: "onenote", tint: "var(--hue-violet)", route: "This computer", act: () => onChoose(ONENOTE_KEY) }
      : {
          id: "onenote", name: "A OneNote notebook", glyph: "onenote", tint: "var(--hue-violet)",
          route: computers.length ? `On ${computers[0]!.name}, in Spectra for desktop` : "Needs Spectra for desktop",
          act: () => onLeave(() => router.push(computers.length ? `${DEVICES_HREF}?notebooks=1` : `${DEVICES_HREF}?connect=1`)),
        },
    ...(computers.length
      ? computers.map((source) => ({
          id: source.key, name: `A folder on ${source.name}`, glyph: "computer" as IconName, tint: sourceTint(source),
          route: source.key === `computer:${here}` ? "This computer" : "Through Spectra for desktop", act: () => onChoose(source.key),
        }))
      : [{ id: "computer", name: "A folder on your computer", glyph: "computer" as IconName, tint: SOURCE_TINT.computer, route: "Set up Spectra for desktop", act: () => onLeave(() => router.push(`${DEVICES_HREF}?connect=1`)) }]),
    { id: DEVICE_KEY, name: "A file from this device", glyph: "upload", route: "Copied into Spectra", act: () => onChoose(DEVICE_KEY) },
  ];
  return (
    <section className="add-where" aria-labelledby="add-where-title">
      <h3 id="add-where-title" className="add-where-title">Or say where it is</h3>
      <ul className="add-where-list">
        {spots.map((spot) => (
          <li key={spot.id} className="add-where-item">
            <button type="button" className="add-where-row group" onClick={spot.act}>
              <Icon name={spot.glyph} size={16} className="shrink-0" style={{ color: spot.tint ?? "var(--text-secondary)" }} />
              <span className="add-where-name">{spot.name}</span>
              <span className="add-where-route">{spot.route}</span>
              <Icon name="chevronRight" size={14} className="add-where-go" />
            </button>
            {spot.also ? (
              <button type="button" className="add-where-also" onClick={spot.also.act}>
                {spot.also.label}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

type NotionPlace = { kind: "root" } | { kind: "database"; id: string; title: string } | { kind: "group"; id: string; title: string; group: string };
type NotionTick = { kind: "page"; page: NotionPageChoice } | { kind: "folder"; name: string; pages: NotionTreePage[]; groups?: Array<{ name: string; pages: NotionTreePage[] }> };
const UNGROUPED = "";

/**
 * Notion, browsed the way it is arranged there: each database, then its
 * groups (a class, a subject), then pages. Searching finds any shared page.
 * Ticking a group or a database brings its pages into a folder of that name.
 */
function NotionPane({ source, onPicked }: { source: ConnectedSource; onPicked: (picked: Picked | null) => void }) {
  const linked = useLinked(source);
  const createFolder = useMutation(api.orgTree.createFolder);
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState<NotionPageChoice[] | null>(null);
  const [tree, setTree] = useState<{ pages: NotionTreePage[]; containers: NotionTreeContainer[] } | null>(null);
  const [trail, setTrail] = useState<NotionPlace[]>([{ kind: "root" }]);
  const [failed, setFailed] = useState("");
  const { ticked, toggle } = useTicks();
  const known = useRef(new Map<string, NotionTick>());
  const asked = useRef(0);
  const here = trail[trail.length - 1]!;
  const pageKey = (id: string) => id.replace(/-/g, "").toLowerCase();

  useEffect(() => {
    let live = true;
    notionTree(connectionIdOf(source))
      .then((found) => {
        if (!live) return;
        setTree(found);
        // One database and nothing else: start inside it.
        const databases = found.containers.filter((entry) => entry.kind === "database");
        if (databases.length === 1 && found.pages.every((page) => page.parentId)) setTrail([{ kind: "root" }, { kind: "database", id: databases[0]!.id, title: databases[0]!.title }]);
      })
      .catch((error: Error) => live && setFailed(error.message));
    return () => {
      live = false;
    };
  }, [source]);

  useEffect(() => {
    if (!query) {
      setPages(null);
      return;
    }
    const ask = ++asked.current;
    const timer = setTimeout(() => {
      setFailed("");
      searchNotionPages(connectionIdOf(source), query)
        .then((found) => {
          if (ask !== asked.current) return;
          for (const page of found.pages) known.current.set(page.id, { kind: "page", page });
          setPages(found.pages);
        })
        .catch((error: Error) => ask === asked.current && setFailed(error.message));
    }, 250);
    return () => clearTimeout(timer);
  }, [source, query]);

  // What this level shows: folders for databases and groups, then pages.
  const level = useMemo(() => {
    if (!tree) return null;
    const containers = new Map(tree.containers.map((entry) => [entry.id, entry]));
    const databases = tree.containers.filter((entry) => entry.kind === "database");
    const pagesIn = (id: string) => tree.pages.filter((page) => page.parentId === id);
    const groupsOf = (id: string) => {
      const by = new Map<string, NotionTreePage[]>();
      for (const page of pagesIn(id)) by.set(page.group ?? UNGROUPED, [...(by.get(page.group ?? UNGROUPED) ?? []), page]);
      return [...by.entries()].filter(([name]) => name !== UNGROUPED).sort(([a], [b]) => a.localeCompare(b)).map(([name, list]) => ({ name, pages: list }));
    };
    if (here.kind === "root") {
      return {
        folders: databases.map((database) => ({ id: `db:${database.id}`, name: database.title, count: pagesIn(database.id).length, open: { kind: "database" as const, id: database.id, title: database.title },
          tick: { kind: "folder" as const, name: database.title, pages: pagesIn(database.id).filter((page) => !page.group), groups: groupsOf(database.id) } })),
        // Loose pages; a subpage comes with its page, so it isn't listed again.
        pages: tree.pages.filter((page) => !page.parentId || containers.get(page.parentId)?.kind !== "database").filter((page) => !page.parentId || !containers.has(page.parentId)),
      };
    }
    if (here.kind === "database") {
      return {
        folders: groupsOf(here.id).map((group) => ({ id: `group:${here.id}:${group.name}`, name: group.name, count: group.pages.length, open: { kind: "group" as const, id: here.id, title: group.name, group: group.name },
          tick: { kind: "folder" as const, name: group.name, pages: group.pages } })),
        pages: pagesIn(here.id).filter((page) => !page.group),
      };
    }
    return { folders: [], pages: pagesIn(here.id).filter((page) => page.group === here.group) };
  }, [tree, here]);

  useEffect(() => {
    if (!level) return;
    for (const folder of level.folders) known.current.set(folder.id, folder.tick);
    for (const page of level.pages) known.current.set(page.id, { kind: "page", page: { id: page.id, title: page.title, icon: page.icon } });
  }, [level]);

  useEffect(() => {
    const ticks = [...ticked].flatMap((id) => (known.current.has(id) ? [{ id, entry: known.current.get(id)! }] : []));
    const chosen = ticks.map(({ entry }) => entry);
    const total = chosen.reduce((sum, entry) => sum + (entry.kind === "page" ? 1 : entry.pages.length + (entry.groups ?? []).reduce((n, group) => n + group.pages.length, 0)), 0);
    const folders = chosen.filter((entry) => entry.kind === "folder").length;
    onPicked(
      chosen.length
        ? {
            summary: pickedSummary([[chosen.length - folders, "page"], [folders, "folder"]]),
            count: chosen.length,
            modes: ["copy", "sync"],
            // One page opens when it lands; several, or a folder of them, fill in after the sheet closes.
            background: !(chosen.length === 1 && chosen[0]!.kind === "page"),
            items: ticks.map(({ id, entry }) => entry.kind === "page"
              ? { id, name: entry.page.title || "Untitled", from: { provider: "notion" as const, connectionId: connectionIdOf(source), externalId: entry.page.id } }
              : { id, name: entry.name, folder: true }),
            run: async (mode, into, progress) => {
              const live = chosen.length === 1 && chosen[0]!.kind === "page";
              let first: AddedTarget | undefined;
              let done = 0;
              let added = 0;
              const missed: string[] = [];
              const coming: string[] = [];
              // A page comes in at once; one with subpages becomes a folder now and fills in after the sheet closes.
              const bring = async (page: { id: string; title?: string }, parentNodeId: string | null) => {
                try {
                  const connectionId = connectionIdOf(source);
                  const made = await notionTreeRound({ connectionId, pageId: page.id, parentNodeId, copy: mode === "copy", start: true });
                  added += made.added;
                  if (made.next) {
                    const title = page.title || "Untitled";
                    importJobs.add({
                      id: newJobId(), kind: "notion", connectionId, pageId: page.id, copy: mode === "copy", title, folderNodeId: made.folderNodeId,
                      next: { queue: made.next, sourceMountId: made.sourceMountId, ...(made.rootNodeId ? { rootNodeId: made.rootNodeId } : {}) },
                    });
                    coming.push(title);
                  }
                  if (live && !made.folderNodeId && made.workId) first ??= { workId: made.workId };
                  return made.folderNodeId;
                } catch (error) {
                  if (live) throw error;
                  missed.push(page.title || "Untitled");
                  return null;
                } finally {
                  done += 1;
                  if (!live) progress(done, total);
                }
              };
              if (!live) progress(0, total);
              for (const { id, entry } of ticks) {
                if (into.skip.has(id)) continue;
                const place = into.at(id);
                if (entry.kind === "page") {
                  const folder = await bring(entry.page, place.nodeId);
                  first ??= folder ? { nodeId: folder } : undefined;
                  continue;
                }
                const made = await createFolder({ name: entry.name, parentId: place.nodeId });
                first ??= { nodeId: made.nodeId };
                for (const group of entry.groups ?? []) {
                  const inner = await createFolder({ name: group.name, parentId: made.nodeId });
                  for (const page of group.pages) await bring(page, inner.nodeId);
                }
                for (const page of entry.pages) await bring(page, made.nodeId);
              }
              return { added, missed, noun: "page", first, coming };
            },
          }
        : null,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticked, source]);

  const crumbs = trail.map((step) => (step.kind === "root" ? "Notion" : step.title));
  return (
    <div className="add-sheet-pane">
      <SearchField label="Find a Notion page" value={query} onChange={setQuery} autoFocus />
      {query ? null : (
        <nav className="add-sheet-trail" aria-label="Where in Notion">
          {crumbs.map((name, index) => (
            <button
              key={`${index}:${name}`}
              type="button"
              className="add-sheet-trail-step"
              aria-current={index === crumbs.length - 1 ? "location" : undefined}
              onClick={() => setTrail((current) => current.slice(0, index + 1))}
            >
              {name}
            </button>
          ))}
        </nav>
      )}
      {failed ? (
        <p className="add-sheet-problem" role="alert">{failed}</p>
      ) : query ? (
        pages === null ? (
          <div data-life-ghost className="add-sheet-ghost" aria-hidden />
        ) : !pages.length ? (
          <p className="add-sheet-quiet">No shared page has that title.</p>
        ) : (
          <PickList
            label="Notion pages"
            rows={pages.map((page) => ({ id: page.id, name: page.title || "Untitled", glyph: "notion", inLibrary: linked.get(pageKey(page.id)) }))}
            ticked={ticked}
            onToggle={toggle}
          />
        )
      ) : !level ? (
        <div data-life-ghost className="add-sheet-ghost" aria-hidden />
      ) : !level.folders.length && !level.pages.length ? (
        <p className="add-sheet-quiet">
          {here.kind === "root" ? "No pages are shared with Spectra yet. In Notion, open a page's ··· menu, then Connections." : "Nothing here."}
        </p>
      ) : (
        <PickList
          label="Notion databases, groups and pages"
          rows={[
            ...level.folders.map((folder) => ({
              id: folder.id,
              name: folder.name,
              glyph: "folder" as IconName,
              detail: count(folder.count, "page"),
              onOpen: () => setTrail((current) => [...current, folder.open]),
            })),
            ...level.pages.map((page) => ({ id: page.id, name: page.title || "Untitled", glyph: "notion" as IconName, inLibrary: linked.get(pageKey(page.id)) })),
          ]}
          ticked={ticked}
          onToggle={toggle}
        />
      )}
      <p className="add-sheet-quiet add-sheet-note">
        <Icon name="folder" size={13} />A group or a page with subpages comes in as a folder, and new subpages follow.
      </p>
    </div>
  );
}

/**
 * OneDrive, browsed in place: folders open on a press, Word, Excel and
 * PowerPoint files and whole folders can be ticked. The browser reads
 * Microsoft directly with a short token; nothing passes through Spectra.
 */
function OneDrivePane({ source, onPicked }: { source: ConnectedSource; onPicked: (picked: Picked | null) => void }) {
  const linked = useLinked(source);
  const [trail, setTrail] = useState<Array<{ id: string | null; name: string }>>([{ id: null, name: "OneDrive" }]);
  const [entries, setEntries] = useState<OneDriveEntry[] | null>(null);
  const [known, setKnown] = useState<Map<string, OneDriveEntry>>(new Map());
  /** The folders each entry was found in, which often say its subject. */
  const paths = useRef(new Map<string, string>());
  const { ticked, toggle } = useTicks();
  const [failed, setFailed] = useState("");
  const here = trail[trail.length - 1]!;
  const inside = trail.slice(1).map((step) => step.name).join("/");
  // The same file synced from a computer folder inside OneDrive: shown, so a second copy is a choice.
  const fileNames = useMemo(() => (entries ?? []).filter((entry) => !entry.folder).map((entry) => entry.name), [entries]);
  const twins = useQuery(api.connections.alsoOnComputers, fileNames.length ? { names: fileNames } : "skip") as Record<string, string> | undefined;

  useEffect(() => {
    let live = true;
    setEntries(null);
    setFailed("");
    listOneDrive(connectionIdOf(source), here.id)
      .then((next) => {
        if (!live) return;
        setEntries(next);
        for (const entry of next) paths.current.set(entry.id, inside);
        setKnown((current) => new Map([...current, ...next.map((entry) => [entry.id, entry] as const)]));
      })
      .catch((error: unknown) => live && setFailed(error instanceof Error ? error.message : "OneDrive didn't answer. Try again."));
    return () => {
      live = false;
    };
  }, [source, here.id, inside]);

  useEffect(() => {
    const chosen = [...ticked].flatMap((id) => (known.get(id) ? [known.get(id)!] : []));
    const folders = chosen.filter((item) => item.folder);
    const files = chosen.filter((item) => !item.folder);
    onPicked(
      chosen.length
        ? {
            summary: pickedSummary([[files.length, "file"], [folders.length, "folder"]]),
            count: chosen.length,
            modes: ["copy", "sync"],
            background: folders.length > 0,
            items: chosen.map((item) => ({
              id: item.id, name: item.name, folder: item.folder, path: paths.current.get(item.id),
              from: { provider: "microsoft" as const, connectionId: connectionIdOf(source), externalId: item.id },
            })),
            run: async (mode, into, progress) => {
              let first: AddedTarget | undefined;
              const coming: string[] = [];
              const already: AlreadyHere[] = [];
              const { added, missed } = await each(chosen.filter((item) => !into.skip.has(item.id)), progress, async (item) => {
                const place = into.at(item.id);
                if (!item.folder) {
                  const input = { provider: "microsoft" as const, connectionId: connectionIdOf(source), externalId: item.id, parentNodeId: place.nodeId, copy: mode === "copy" };
                  const made = await importCloud(input);
                  if (made.already?.length) {
                    already.push(...alreadyOf(made.already, () => importCloud({ ...input, force: true })));
                    return 0;
                  }
                  if (!made.workId) return 0;
                  first ??= { workId: made.workId };
                  return 1;
                }
                const made = await importOneDriveFolder({ connectionId: connectionIdOf(source), folderId: item.id, parentNodeId: place.nodeId, copy: mode === "copy" });
                if (made.folderNodeId) first ??= { nodeId: made.folderNodeId };
                handOffFolder("microsoft", connectionIdOf(source), item.name, made);
                coming.push(item.name);
                return 0;
              });
              return { added, missed, noun: "file", first, coming, already };
            },
          }
        : null,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticked, known, source]);

  return (
    <div className="add-sheet-pane">
      <nav className="add-sheet-trail" aria-label="Where in OneDrive">
        {trail.map((step, index) => (
          <button
            key={step.id ?? "root"}
            type="button"
            className="add-sheet-trail-step"
            aria-current={index === trail.length - 1 ? "location" : undefined}
            onClick={() => setTrail((current) => current.slice(0, index + 1))}
          >
            {step.name}
          </button>
        ))}
      </nav>
      {failed ? (
        <p className="add-sheet-problem" role="alert">{failed}</p>
      ) : entries === null ? (
        <div data-life-ghost className="add-sheet-ghost" aria-hidden />
      ) : !entries.length ? (
        <p className="add-sheet-quiet">No Word, Excel or PowerPoint files here.</p>
      ) : (
        <>
          <PickList
            label="OneDrive files and folders"
            rows={entries.map((entry) => ({
              id: entry.id,
              name: entry.name,
              glyph: entry.folder ? "folder" : entry.kind === "onedrive_xlsx" ? "excel" : entry.kind === "onedrive_pptx" ? "powerpoint" : "word",
              inLibrary: linked.get(entry.id),
              ...(!entry.folder && twins?.[entry.name.trim().toLowerCase()] ? { alsoOn: twins[entry.name.trim().toLowerCase()] } : {}),
              ...(entry.folder ? { onOpen: () => setTrail((current) => [...current, { id: entry.id, name: entry.name }]) } : {}),
            }))}
            ticked={ticked}
            onToggle={toggle}
          />
        </>
      )}
    </div>
  );
}

/** What picked Drive files and folders become: each file linked or copied, each folder's files once. */
function drivePicked(source: ConnectedSource, chosen: DrivePick[], path = ""): Picked | null {
  if (!chosen.length) return null;
  const folders = chosen.filter((item) => item.folder);
  const files = chosen.filter((item) => !item.folder);
  return {
    summary: pickedSummary([[files.length, "file"], [folders.length, "folder"]]),
    count: chosen.length,
    modes: ["copy", "sync"],
    background: folders.length > 0,
    items: chosen.map((item) => ({ id: item.id, name: item.name, folder: item.folder, path, from: { provider: "google" as const, connectionId: connectionIdOf(source), externalId: item.id } })),
    run: async (mode, into, progress) => {
      let first: AddedTarget | undefined;
      const coming: string[] = [];
      const { added, missed } = await each(chosen.filter((item) => !into.skip.has(item.id)), progress, async (item) => {
        const place = into.at(item.id);
        if (!item.folder) {
          const made = await importCloud({ provider: "google", connectionId: connectionIdOf(source), externalId: item.id, parentNodeId: place.nodeId, copy: mode === "copy" });
          if (!made.workId) return 0;
          first ??= { workId: made.workId };
          return 1;
        }
        const made = await importDriveFolder({ connectionId: connectionIdOf(source), folderId: item.id, parentNodeId: place.nodeId, copy: mode === "copy" });
        if (made.folderNodeId) first ??= { nodeId: made.folderNodeId };
        handOffFolder("google", connectionIdOf(source), item.name, made);
        coming.push(item.name);
        return 0;
      });
      return { added, missed, noun: "file", first, coming };
    },
  };
}

const driveGlyph = (item: DrivePick): IconName =>
  item.folder ? "folder" : item.kind === "google_sheet" ? "googleSheets" : item.kind === "google_slides" ? "googleSlides" : "googleDocs";

/**
 * Google Drive. If the student let Spectra see their whole Drive, its folders
 * are browsed right here, like OneDrive; otherwise Google's own picker opens,
 * and Spectra offers the whole-Drive view once.
 */
function DrivePane({ source, onPicked }: { source: ConnectedSource; onPicked: (picked: Picked | null) => void }) {
  const [access, setAccess] = useState<{ offered: boolean; allowed: boolean; picker: boolean } | null>(null);
  const connectionId = connectionIdOf(source);
  useEffect(() => {
    let live = true;
    setAccess(null);
    driveAccess(connectionId)
      .then((next) => live && setAccess(next))
      .catch(() => live && setAccess({ offered: false, allowed: false, picker: true }));
    return () => {
      live = false;
    };
  }, [connectionId]);
  if (!access) return <div className="add-sheet-pane"><div data-life-ghost className="add-sheet-ghost" aria-hidden /></div>;
  if (access.allowed) return <DriveBrowser source={source} onPicked={onPicked} />;
  return <DrivePicker source={source} onPicked={onPicked} offerBrowse={access.offered} />;
}

function DriveBrowser({ source, onPicked }: { source: ConnectedSource; onPicked: (picked: Picked | null) => void }) {
  const linked = useLinked(source);
  const [trail, setTrail] = useState<Array<{ id: string | null; name: string }>>([{ id: null, name: "My Drive" }]);
  const [entries, setEntries] = useState<DrivePick[] | null>(null);
  const [known, setKnown] = useState<Map<string, DrivePick>>(new Map());
  const { ticked, toggle } = useTicks();
  const [failed, setFailed] = useState("");
  const here = trail[trail.length - 1]!;

  useEffect(() => {
    let live = true;
    setEntries(null);
    setFailed("");
    listDrive(connectionIdOf(source), here.id)
      .then((next) => {
        if (!live) return;
        setEntries(next);
        setKnown((current) => new Map([...current, ...next.map((entry) => [entry.id, entry] as const)]));
      })
      .catch((error: unknown) => live && setFailed(error instanceof Error ? error.message : "Drive didn't answer. Try again."));
    return () => {
      live = false;
    };
  }, [source, here.id]);

  useEffect(() => {
    onPicked(drivePicked(source, [...ticked].flatMap((id) => (known.get(id) ? [known.get(id)!] : [])), trail.slice(1).map((step) => step.name).join("/")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticked, known, source]);

  return (
    <div className="add-sheet-pane">
      <nav className="add-sheet-trail" aria-label="Where in Google Drive">
        {trail.map((step, index) => (
          <button
            key={step.id ?? "root"}
            type="button"
            className="add-sheet-trail-step"
            aria-current={index === trail.length - 1 ? "location" : undefined}
            onClick={() => setTrail((current) => current.slice(0, index + 1))}
          >
            {step.name}
          </button>
        ))}
      </nav>
      {failed ? (
        <p className="add-sheet-problem" role="alert">{failed}</p>
      ) : entries === null ? (
        <div data-life-ghost className="add-sheet-ghost" aria-hidden />
      ) : !entries.length ? (
        <p className="add-sheet-quiet">No Docs, Sheets or Slides here.</p>
      ) : (
        <PickList
          label="Drive files and folders"
          rows={entries.map((entry) => ({
            id: entry.id,
            name: entry.name,
            glyph: driveGlyph(entry),
            inLibrary: linked.get(entry.id),
            ...(entry.folder ? { onOpen: () => setTrail((current) => [...current, { id: entry.id, name: entry.name }]) } : {}),
          }))}
          ticked={ticked}
          onToggle={toggle}
        />
      )}
    </div>
  );
}

function DrivePicker({ source, onPicked, offerBrowse }: { source: ConnectedSource; onPicked: (picked: Picked | null) => void; offerBrowse: boolean }) {
  const linked = useLinked(source);
  const [items, setItems] = useState<DrivePick[]>([]);
  const { ticked, setTicked, toggle } = useTicks();
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState("");

  const choose = async () => {
    setOpening(true);
    setFailed("");
    try {
      const picked = await pickDriveItems(connectionIdOf(source));
      if (!picked.length) return;
      setItems((current) => [...current.filter((item) => !picked.some((next) => next.id === item.id)), ...picked]);
      setTicked((current) => new Set([...current, ...picked.filter((item) => !linked.has(item.id)).map((item) => item.id)]));
    } catch (error) {
      setFailed(error instanceof Error ? error.message : "Drive didn't open. Try again.");
    } finally {
      setOpening(false);
    }
  };

  const allowBrowse = () => {
    const back = window.location.pathname.startsWith("/library") ? `/library?add=${encodeURIComponent(`cloud:${connectionIdOf(source)}`)}` : hereForReturn();
    startConnect("google", back, { connectionId: connectionIdOf(source), browse: true });
  };

  useEffect(() => {
    onPicked(drivePicked(source, items.filter((item) => ticked.has(item.id))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, ticked, source]);

  return (
    <div className="add-sheet-pane">
      <div className="add-sheet-drive">
        <span className="connected-tile add-sheet-drive-tile" style={{ "--tile-tint": SOURCE_TINT.google } as CSSProperties} aria-hidden>
          <Icon name="drive" size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-ui font-medium text-[var(--text-primary)]">Pick in Google Drive</p>
          <p className="add-sheet-quiet">Spectra sees only the Docs, Sheets, Slides and folders you pick here, nothing else in your Drive.</p>
        </div>
        <Button variant={items.length ? "secondary" : "primary"} size="sm" disabled={opening} onClick={() => void choose()}>
          {opening ? <Icon name="working" size={14} animate /> : null}
          {items.length ? "Pick more" : "Open Drive"}
        </Button>
      </div>
      {offerBrowse && !items.length ? (
        <div className="add-sheet-browse-offer">
          <p className="add-sheet-quiet">Rather see your Drive&rsquo;s folders right here? Google asks once. Nothing comes into Spectra until you pick it.</p>
          <Button variant="secondary" size="sm" onClick={allowBrowse}>Show my whole Drive here</Button>
        </div>
      ) : null}
      {failed ? <p className="add-sheet-problem" role="alert">{failed}</p> : null}
      {items.length ? (
        <PickList
          label="Picked in Drive"
          rows={items.map((item) => ({
            id: item.id,
            name: item.name,
            glyph: driveGlyph(item),
            detail: item.folder ? "Its files, once" : undefined,
            inLibrary: linked.get(item.id),
          }))}
          ticked={ticked}
          onToggle={toggle}
        />
      ) : null}
    </div>
  );
}
