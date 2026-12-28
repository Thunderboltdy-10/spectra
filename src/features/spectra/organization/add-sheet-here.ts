"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  allowBridgeFind,
  bridgeNotebookContents,
  bridgeOnenoteNotebooks,
  BRIDGE_OUTDATED,
  findOnBridge,
  selectBridgeNotebook,
  type BridgeFound,
  type BridgeNotebookChoice,
} from "../bridge/client";

/*
 * What this computer keeps, found by name from the Add sheet: files and
 * folders through Spectra for desktop's own index, and OneNote's notebooks,
 * sections and pages. Both answer only here, on the computer they are on, and
 * both cost the server nothing.
 */

const LOOK_AGAIN_MS = 900;
const TYPING_MS = 120;

export type HereFound =
  /** Not this computer, or its app is closed or too old to look. */
  | { state: "off" }
  /** The person hasn't said yes on this computer yet. */
  | { state: "ask" }
  | { state: "looking" }
  | { state: "failed"; why: string }
  | { state: "done"; hits: BridgeFound[]; more: boolean };

/** Files and folders on this computer; with no words, the ones changed last. */
export function useFoundHere(term: string, on: boolean, covered: readonly string[]) {
  const [found, setFound] = useState<HereFound>({ state: "off" });
  const [asking, setAsking] = useState(false);
  const [round, setRound] = useState(0);
  const drives = covered.join("|");
  useEffect(() => {
    if (!on) {
      setFound({ state: "off" });
      return;
    }
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      try {
        const answer = await findOnBridge(term, drives ? drives.split("|") : []);
        if (!live) return;
        if (!answer.allowed) return setFound({ state: "ask" });
        setFound(answer.hits.length || !answer.searching ? { state: "done", hits: answer.hits, more: answer.searching } : { state: "looking" });
        // The first time, the names are still being read: what is there already shows, and the rest joins.
        if (answer.searching) timer = setTimeout(() => void look(), LOOK_AGAIN_MS);
      } catch (error) {
        if (!live) return;
        const why = error instanceof Error ? error.message : "";
        setFound(why === BRIDGE_OUTDATED ? { state: "off" } : { state: "failed", why: why || "It didn't answer. Try again." });
      }
    };
    timer = setTimeout(() => void look(), term ? TYPING_MS : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [on, term, drives, round]);
  const allow = useCallback(async () => {
    setAsking(true);
    try {
      if (await allowBridgeFind(true)) setRound((current) => current + 1);
    } catch (error) {
      setFound({ state: "failed", why: error instanceof Error ? error.message : "It didn't answer. Try again." });
    } finally {
      setAsking(false);
    }
  }, []);
  return { found, asking, allow };
}

/** A notebook, a section or a top page, and what choosing it syncs. */
export type NoteHit = {
  id: string;
  kind: "notebook" | "section" | "page";
  name: string;
  /** "Physics › Mechanics". */
  within: string;
  notebookId: string;
  target: string;
  /** It comes in already. */
  synced: boolean;
  folder: false;
};

type Notes = { running: boolean; hits: NoteHit[] };
/** Read once and kept while someone adds things: OneNote takes a moment for each notebook. */
const NOTES_KEPT_MS = 3 * 60_000;
let kept: { at: number; notes: Promise<Notes> } | null = null;

async function readNotes(start: boolean): Promise<Notes> {
  const { running, notebooks } = await bridgeOnenoteNotebooks(start);
  if (!running) return { running, hits: [] };
  const hits: NoteHit[] = [];
  for (const notebook of notebooks) {
    const contents = await bridgeNotebookContents(notebook.id).catch(() => null);
    const whole = Boolean(contents ? contents.synced && !contents.choice : notebook.synced && !notebook.part);
    const sections = new Set(contents?.choice?.sections);
    const pages = new Set(contents?.choice?.pages);
    hits.push({ id: `${notebook.id}|`, kind: "notebook", name: notebook.name, within: "", notebookId: notebook.id, target: notebook.id, synced: whole, folder: false });
    for (const section of contents?.sections ?? []) {
      if (!section.readable) continue;
      const within = [notebook.name, ...section.groups].join(" › ");
      const inSync = whole || sections.has(section.id);
      hits.push({ id: `${notebook.id}|${section.id}`, kind: "section", name: section.name, within, notebookId: notebook.id, target: section.id, synced: inSync, folder: false });
      for (const page of section.pages)
        hits.push({ id: `${notebook.id}|${section.id}|${page.id}`, kind: "page", name: page.title || "Untitled page", within: `${within} › ${section.name}`, notebookId: notebook.id, target: page.id, synced: inSync || pages.has(page.id), folder: false });
    }
  }
  return { running, hits };
}

function notes(start: boolean) {
  if (!start && kept && Date.now() - kept.at < NOTES_KEPT_MS) return kept.notes;
  const mine = { at: Date.now(), notes: readNotes(start) };
  kept = mine;
  // One that failed, or found OneNote closed, is asked again next time.
  void mine.notes.then((read) => !read.running && kept === mine && (kept = null), () => kept === mine && (kept = null));
  return mine.notes;
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const NOTES_SHOWN = 12;
const ORDER = { notebook: 0, section: 1, page: 2 } as const;

/** Every word is in the name, or in what holds it with at least one in the name itself. */
export function matchNotes(hits: readonly NoteHit[], term: string) {
  const words = plain(term).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return hits
    .flatMap((hit) => {
      const name = plain(hit.name);
      const inName = words.filter((word) => name.includes(word)).length;
      if (!inName || !words.every((word) => name.includes(word) || plain(hit.within).includes(word))) return [];
      return [{ hit, rank: (inName === words.length ? 0 : 10) + (name.startsWith(words[0]!) ? 0 : 3) + ORDER[hit.kind] }];
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, NOTES_SHOWN)
    .map(({ hit }) => hit);
}

export type NotesFound = { state: "off" } | { state: "closed" } | { state: "looking" } | { state: "done"; hits: NoteHit[] };

/** OneNote on this computer. Closed, it says so, and only a press opens it. */
export function useNotesHere(on: boolean) {
  const [found, setFound] = useState<NotesFound>({ state: "off" });
  const live = useRef(true);
  const look = useCallback((start: boolean) => {
    setFound({ state: "looking" });
    notes(start)
      .then((read) => live.current && setFound(read.running ? { state: "done", hits: read.hits } : { state: "closed" }))
      .catch(() => live.current && setFound({ state: "off" }));
  }, []);
  useEffect(() => {
    live.current = true;
    if (on) look(false);
    return () => {
      live.current = false;
    };
  }, [look, on]);
  return { found, open: () => look(true) };
}

/** Syncs the chosen notebooks, sections and pages, each with what already syncs from its notebook. */
export async function syncNotes(chosen: readonly NoteHit[]) {
  const byNotebook = new Map<string, NoteHit[]>();
  for (const hit of chosen) byNotebook.set(hit.notebookId, [...(byNotebook.get(hit.notebookId) ?? []), hit]);
  for (const [notebookId, hits] of byNotebook) {
    let choice: BridgeNotebookChoice | undefined;
    if (!hits.some((hit) => hit.kind === "notebook")) {
      const now = await bridgeNotebookContents(notebookId);
      if (now.synced && !now.choice) continue;
      const of = (kind: NoteHit["kind"], had: string[] = []) => [...new Set([...had, ...hits.filter((hit) => hit.kind === kind).map((hit) => hit.target)])];
      choice = { sections: of("section", now.choice?.sections), pages: of("page", now.choice?.pages) };
    }
    await selectBridgeNotebook(notebookId, choice);
  }
  kept = null;
}
