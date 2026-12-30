"use client";

import { computerOf, onAfarFiles, storeOf } from "./afar/computers";
import { askCode, atKey, type CodeAt, type CodeEntry, type CodeOpened, type CodeTerminal } from "./protocol";
import { codeStore } from "./store";

/*
 * One place with files: a project's folder, or a thread's separate copy. What
 * is open in it, and what was typed and not saved, stays here while the person
 * goes elsewhere in Spectra. The words being edited are the editor's own
 * (`Held`); this knows what the computer has, and never saves over anything
 * the person hasn't seen.
 */

/** The editor's side of an open file. */
export type Held = {
  text: () => string;
  /** The file's words became these on the computer: take them, keeping the place and the undo steps. */
  take: (text: string) => void;
};

export type Folder = { entries: readonly CodeEntry[]; leftOut: number; stamp: string; trouble?: undefined } | { trouble: string };

export type OpenFile = {
  path: string;
  is: "reading" | "text" | "binary" | "large" | "trouble";
  /** The words on the computer when last read or saved, with plain line ends. */
  text: string;
  version: string | null;
  stamp: string;
  size: number;
  trouble: string;
  /** Every line ends the Windows way; it is saved as it came. */
  crlf: boolean;
  dirty: boolean;
  saving: boolean;
  /** It is different on the computer from what the edits started from. `text` null: deleted, or no longer text. */
  clash: { text: string | null; version: string | null; stamp: string; gone: boolean; crlf: boolean } | null;
};

export type PlaceView = {
  folders: Readonly<Record<string, Folder>>;
  spread: ReadonlySet<string>;
  /** Shows what git leaves out as well. */
  all: boolean;
  files: readonly OpenFile[];
  /** What the panel beside the chat shows: the tree, an open file, the changes, the app running, or the terminals. */
  side: null | "files" | "changes" | "app" | "terminal" | { path: string };
  terminals: readonly CodeTerminal[];
  terminal: string | null;
};

export type PlaceWorld = { ask: typeof askCode; show: typeof codeStore.show };

const sentence = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong on this computer.");

/** The Windows way at every line, or nothing to convert: a mixed file is left exactly as it is. */
export function plainLines(text: string): { text: string; crlf: boolean } {
  const crlf = text.includes("\r\n") && !/(^|[^\r])\n|\r(?!\n)/.test(text);
  return { text: crlf ? text.replaceAll("\r\n", "\n") : text, crlf };
}

export class Place {
  private view: PlaceView = { folders: {}, spread: new Set([""]), all: false, files: [], side: null, terminals: [], terminal: null };
  private listeners = new Set<() => void>();
  private held = new Map<string, Held>();
  private front = false;
  private told = "";

  constructor(readonly at: CodeAt, private readonly world: PlaceWorld) {}

  /** The other computer it is on, or null. */
  computer = () => computerOf(projectIn(this.at));

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  now = () => this.view;
  private set(next: Partial<PlaceView>) {
    this.view = { ...this.view, ...next };
    for (const listener of this.listeners) listener();
    this.tell();
  }

  /* ------------------------------------------------ Following the computer */

  /** In front and looked at: only then does the computer look at these files. */
  setFront = (front: boolean) => {
    if (front === this.front) return;
    this.front = front;
    if (front) this.tell();
    else {
      this.told = "";
      this.world.show(null);
    }
  };

  private tell() {
    if (!this.front) return;
    const known: Record<string, string> = {};
    if (this.filesShown()) {
      for (const path of this.shownFolders()) {
        const folder = this.view.folders[path];
        if (folder && folder.trouble === undefined) known[path] = folder.stamp;
      }
    }
    for (const file of this.view.files) if (file.is !== "reading") known[file.path] = file.clash?.stamp ?? file.stamp;
    const words = JSON.stringify(known);
    if (words === this.told) return;
    this.told = words;
    this.world.show(words === "{}" ? null : { at: this.at, known });
  }

  /** The tree is there, alone or beside a file. */
  private filesShown = () => this.view.side === "files" || typeof this.view.side === "object" && this.view.side !== null;

  private shownFolders() {
    return [...this.view.spread].filter((path) => {
      for (let at = path; at; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) if (!this.view.spread.has(at)) return false;
      return true;
    });
  }

  moved = (now: Record<string, string>) => {
    for (const [path, stamp] of Object.entries(now)) {
      const file = this.file(path);
      if (file) {
        if (stamp !== (file.clash?.stamp ?? file.stamp)) void this.look(path);
      } else if (path in this.view.folders) void this.list(path);
    }
  };

  /* ----------------------------------------------------------------- Folders */

  private list = async (path: string) => {
    const all = this.view.all;
    const folder: Folder = await this.world.ask("list", { at: this.at, path, all }).catch((error: unknown) => ({ trouble: sentence(error) }));
    if (all === this.view.all) this.set({ folders: { ...this.view.folders, [path]: folder } });
  };

  spreadOut = (path: string, open: boolean) => {
    const spread = new Set(this.view.spread);
    if (open) spread.add(path);
    else spread.delete(path);
    this.set({ spread });
    if (open) void this.list(path);
  };

  showAll = (all: boolean) => {
    this.set({ all });
    for (const path of this.shownFolders()) void this.list(path);
  };

  find = (query: string) => this.world.ask("find", { at: this.at, query, all: this.view.all }).then(({ paths }) => paths);

  turnTo = (side: PlaceView["side"]) => {
    const before = this.filesShown();
    this.set({ side });
    if (this.filesShown() && !before) for (const path of this.shownFolders()) void this.list(path);
  };

  /* ------------------------------------------------------------------- Files */

  file = (path: string) => this.view.files.find((file) => file.path === path);
  private put(path: string, next: Partial<OpenFile>) {
    if (this.file(path)) this.set({ files: this.view.files.map((file) => (file.path === path ? { ...file, ...next } : file)) });
  }

  open = (path: string) => {
    const there = this.file(path);
    if (!there) {
      const file: OpenFile = { path, is: "reading", text: "", version: null, stamp: "", size: 0, trouble: "", crlf: false, dirty: false, saving: false, clash: null };
      this.set({ files: [...this.view.files, file] });
    }
    this.turnTo({ path });
    if (!there || there.is === "trouble") void this.look(path);
  };

  close = (path: string) => {
    const index = this.view.files.findIndex((file) => file.path === path);
    if (index < 0) return;
    const files = this.view.files.toSpliced(index, 1);
    const { side } = this.view;
    const beside = files[Math.min(index, files.length - 1)];
    this.held.delete(path);
    this.set({ files });
    if (typeof side === "object" && side?.path === path) this.turnTo(beside ? { path: beside.path } : "files");
  };

  heldOf = (path: string) => this.held.get(path);
  hold = (path: string, held: Held) => void this.held.set(path, held);
  edited = (path: string, dirty: boolean) => {
    if (this.file(path)?.dirty !== dirty) this.put(path, { dirty });
  };

  /** Reads a file again. Untouched, it takes the new words; with edits in it, the person is asked. */
  private look = async (path: string) => {
    let opened: CodeOpened;
    try {
      opened = await this.world.ask("open", { at: this.at, path });
    } catch (error) {
      const file = this.file(path);
      if (!file || file.saving) return;
      if (file.is === "text" && file.dirty) this.put(path, { clash: { text: null, version: null, stamp: "gone", gone: true, crlf: file.crlf } });
      else this.put(path, { is: "trouble", trouble: sentence(error), stamp: "gone", version: null, clash: null });
      return;
    }
    const file = this.file(path);
    // A save on its way says itself what it found.
    if (file && !file.saving) this.met(file, opened);
  };

  private met(file: OpenFile, opened: CodeOpened) {
    const { path } = file;
    if (opened.is !== "text") {
      if (file.dirty) this.put(path, { clash: { text: null, version: null, stamp: opened.stamp, gone: false, crlf: file.crlf } });
      else {
        this.held.delete(path);
        this.put(path, { is: opened.is, size: opened.size, stamp: opened.stamp, clash: null });
      }
      return;
    }
    const { text, crlf } = plainLines(opened.text);
    const { version, stamp } = opened;
    const same = version === file.version || (file.dirty && text === this.held.get(path)?.text());
    if (file.dirty && !same) {
      this.put(path, { clash: { text, version, stamp, gone: false, crlf } });
      return;
    }
    if (!file.dirty) this.held.get(path)?.take(text);
    // Written the same by someone else: there is nothing left to save.
    const dirty = file.dirty && version === file.version;
    this.put(path, { is: "text", text, version, stamp, crlf, dirty, clash: null });
  }

  /** Over the version it was read at. Another one there now is shown, not written over. */
  save = async (path: string): Promise<string | null> => {
    const file = this.file(path);
    const text = this.held.get(path)?.text();
    if (!file || text === undefined || file.is !== "text" || file.saving || file.clash || !file.dirty) return null;
    this.put(path, { saving: true });
    try {
      const saved = await this.world.ask("save", { at: this.at, path, version: file.version, text: file.crlf ? text.replaceAll("\n", "\r\n") : text });
      const now = this.file(path);
      if (!now) return null;
      if (saved.is === "done") this.put(path, { saving: false, text, version: saved.version, stamp: saved.stamp, dirty: this.held.get(path)?.text() !== text });
      else if (saved.is === "gone") this.put(path, { saving: false, clash: { text: null, version: null, stamp: "gone", gone: true, crlf: file.crlf } });
      else {
        this.put(path, { saving: false });
        this.met({ ...now, saving: false }, saved.now);
      }
      return null;
    } catch (error) {
      this.put(path, { saving: false });
      return sentence(error);
    }
  };

  /** Mine, over what the person has now been shown. If it changes once more meanwhile, they are asked once more. */
  keepMine = (path: string) => {
    const clash = this.file(path)?.clash;
    if (!clash || (clash.text === null && !clash.gone)) return Promise.resolve(null);
    this.put(path, { version: clash.version, stamp: clash.stamp, text: clash.text ?? "", crlf: clash.crlf, clash: null, dirty: true });
    return this.save(path);
  };

  takeTheirs = (path: string) => {
    const clash = this.file(path)?.clash;
    if (!clash) return;
    if (clash.gone) return this.close(path);
    if (clash.text === null) {
      this.put(path, { dirty: false, clash: null, is: "reading" });
      void this.look(path);
      return;
    }
    this.held.get(path)?.take(clash.text);
    this.put(path, { text: clash.text, version: clash.version, stamp: clash.stamp, crlf: clash.crlf, dirty: false, clash: null });
  };

  unsaved = () => this.view.files.filter((file) => file.dirty);

  /* --------------------------------------------------------------- Terminals */

  pick = (terminal: string) => this.set({ terminal });

  /** The ones still open from before, as after a reload. */
  readTerminals = async () => {
    const { terminals } = await this.world.ask("terminals", { at: this.at });
    const terminal = terminals.some(({ id }) => id === this.view.terminal) ? this.view.terminal : (terminals.at(-1)?.id ?? null);
    this.set({ terminals, terminal });
    return terminals.length;
  };

  openTerminal = async (cols: number, rows: number) => {
    const { terminal } = await this.world.ask("open-terminal", { at: this.at, cols, rows });
    if (terminal) this.set({ terminals: [...this.view.terminals, terminal], terminal: terminal.id });
    return terminal !== null;
  };

  /** It ended, or the person ends it with all it started. */
  closeTerminal = (id: string, ended = false) => {
    const index = this.view.terminals.findIndex((terminal) => terminal.id === id);
    if (index < 0) return;
    const terminals = this.view.terminals.toSpliced(index, 1);
    const terminal = this.view.terminal === id ? (terminals[Math.min(index, terminals.length - 1)]?.id ?? null) : this.view.terminal;
    this.set({ terminals, terminal });
    if (!ended) void this.world.ask("close-terminal", { terminal: id }, { computer: this.computer() }).catch(() => undefined);
  };
}

const projectIn = (at: CodeAt) => ("project" in at ? at.project : at.copy.projectId);

const places = new Map<string, Place>();

export function placeOf(at: CodeAt): Place {
  const key = atKey(at);
  let place = places.get(key);
  if (!place) places.set(key, (place = new Place(at, { ask: askCode, show: (shown) => storeOf(projectIn(at)).show(shown) })));
  return place;
}

/** Its project or thread was taken away, and with it what was open there. */
export const forgetPlace = (at: CodeAt) => void places.delete(atKey(at));

export const anythingUnsaved = () => [...places.values()].some((place) => place.unsaved().length > 0);

const moved = (at: string, now: Record<string, string>) => places.get(at)?.moved(now);
codeStore.onFiles = moved;
onAfarFiles(moved);
