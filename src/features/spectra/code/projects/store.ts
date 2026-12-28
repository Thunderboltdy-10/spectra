"use client";

import { BRIDGE_WS_ORIGIN } from "../../../../../shared/bridge-port";
import { BRIDGE_OUTDATED, loadBridgeSession } from "../../bridge/client";
import { askCode, CodeAway, type CodeAt, type CodeEvent, type CodeItem, type CodeProject, type CodeThread } from "./protocol";

/*
 * What the page knows, kept current by one socket to this computer. Threads
 * are read whole and then added to: every event carries its number, so one
 * that is already in what was read is left out. A dropped socket reads again.
 */

export type OpenThread = { id: string; items: readonly CodeItem[]; more: boolean };

export type CodeView = {
  phase: "starting" | "ready" | "away" | "outdated";
  projects: readonly CodeProject[];
  threads: readonly CodeThread[];
  open: OpenThread | null;
  /** The thread that was asked for isn't on this computer. */
  missing: string | null;
};

type SocketLike = Pick<WebSocket, "send" | "close"> & {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
};

export type CodeWorld = {
  ask: typeof askCode;
  socket: () => SocketLike | null;
  session: () => string | null;
};

const world: CodeWorld = {
  ask: askCode,
  socket: () => new WebSocket(`${BRIDGE_WS_ORIGIN}/v1/code/live`),
  session: loadBridgeSession,
};

export const EMPTY_VIEW: CodeView = { phase: "starting", projects: [], threads: [], open: null, missing: null };

const newestFirst = (a: CodeThread, b: CodeThread) => b.updatedAt - a.updatedAt;

const withThread = (threads: readonly CodeThread[], thread: CodeThread) => [...threads.filter((other) => other.id !== thread.id), thread].sort(newestFirst);

/** An item in its place: mostly the last, and mostly one that is there already. */
export function withItem(items: readonly CodeItem[], item: CodeItem): readonly CodeItem[] {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (items[index]!.id === item.id) return items.with(index, item);
  }
  let at = items.length;
  while (at > 0 && items[at - 1]!.order > item.order) at -= 1;
  return items.toSpliced(at, 0, item);
}

export class CodeStore {
  private view = EMPTY_VIEW;
  private listeners = new Set<() => void>();
  private socket: SocketLike | null = null;
  private watched: string | null = null;
  private shown: { at: CodeAt; known: Record<string, string> } | null = null;
  /** Told when files on the page changed on the computer. */
  onFiles: ((at: string, now: Record<string, string>) => void) | null = null;
  private users = 0;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Up to where the lists, and the open thread, were read. Null while they are being read. */
  private listSeq: number | null = null;
  private threadSeq: number | null = null;
  private held: CodeEvent[] = [];
  private reading = 0;

  constructor(private readonly world: CodeWorld) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  now = () => this.view;

  private set(next: Partial<CodeView>) {
    this.view = { ...this.view, ...next };
    for (const listener of this.listeners) listener();
  }

  /** Follows this computer while something shows it. */
  follow = () => {
    this.users += 1;
    if (this.users === 1) this.connect();
    return () => {
      this.users -= 1;
      if (this.users === 0) this.drop();
    };
  };

  private drop() {
    clearTimeout(this.timer);
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
  }

  /** Tries again now, as when the desktop app came back. */
  retry = () => {
    if (this.users === 0) return;
    this.tries = 0;
    this.drop();
    this.connect();
  };

  private connect() {
    const session = this.world.session();
    const socket = session ? this.world.socket() : null;
    if (!socket) {
      this.set({ phase: "away" });
      this.later();
      return;
    }
    this.socket = socket;
    socket.onopen = () => socket.send(JSON.stringify({ session }));
    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      for (const told of JSON.parse(String(event.data)) as CodeEvent[]) this.hear(told);
      this.flush();
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      // An older Spectra for desktop has no such socket; asking says which it is.
      if (this.view.phase !== "ready" || this.tries > 0) void this.readLists();
      this.later();
    };
  }

  private later() {
    clearTimeout(this.timer);
    this.tries += 1;
    this.timer = setTimeout(() => this.connect(), Math.min(30_000, 500 * 2 ** this.tries));
  }

  private pending: Partial<CodeView> | null = null;
  private latest = <K extends keyof CodeView>(key: K): CodeView[K] => (this.pending && key in this.pending ? (this.pending[key] as CodeView[K]) : this.view[key]);
  private change(next: Partial<CodeView>) {
    this.pending = { ...this.pending, ...next };
  }
  /** One message can hold many events: the page is drawn once for all of them. */
  private flush() {
    const next = this.pending;
    this.pending = null;
    if (next) this.set(next);
  }

  private hear(event: CodeEvent) {
    switch (event.is) {
      case "ready":
        this.tries = 0;
        void this.readLists();
        this.watch(this.watched, true);
        if (this.shown) this.tell({ files: this.shown });
        return;
      case "files":
        this.onFiles?.(event.at, event.now);
        return;
      case "watching":
        if (event.threadId && event.threadId === this.watched) void this.readThread(event.threadId);
        return;
      case "missed":
        void this.readLists();
        if (this.watched) void this.readThread(this.watched);
        return;
      case "item":
      case "more":
        if (event.threadId !== this.watched) return;
        if (this.threadSeq === null) this.held.push(event);
        else if (event.seq > this.threadSeq) this.apply(event);
        return;
      default:
        if (this.listSeq === null) this.held.push(event);
        else if (event.seq > this.listSeq) this.apply(event);
    }
  }

  private apply(event: CodeEvent) {
    const open = this.latest("open");
    switch (event.is) {
      case "thread":
        return this.change({ threads: withThread(this.latest("threads"), event.thread) });
      case "thread-gone":
        return this.change({
          threads: this.latest("threads").filter((thread) => thread.id !== event.threadId),
          ...(this.watched === event.threadId ? { open: null, missing: event.threadId } : {}),
        });
      case "project":
        return this.change({ projects: [...this.latest("projects").filter((project) => project.id !== event.project.id), event.project] });
      case "project-gone":
        return this.change({ projects: this.latest("projects").filter((project) => project.id !== event.projectId) });
      case "item":
        return open ? this.change({ open: { ...open, items: withItem(open.items, event.item) } }) : undefined;
      case "more": {
        const item = open?.items.findLast((other) => other.id === event.id);
        if (open && item) this.change({ open: { ...open, items: withItem(open.items, { ...item, text: (item.text ?? "") + event.text }) } });
      }
    }
  }

  private release(mine: (event: CodeEvent) => boolean, after: number) {
    const ready = this.held.filter(mine);
    this.held = this.held.filter((event) => !mine(event));
    for (const event of ready) if ("seq" in event && event.seq > after) this.apply(event);
  }

  private async readLists() {
    this.listSeq = null;
    try {
      const { projects, threads, seq } = await this.world.ask("state", {});
      this.listSeq = seq;
      this.change({ phase: "ready", projects, threads: [...threads].sort(newestFirst) });
      this.release((event) => event.is !== "item" && event.is !== "more", seq);
    } catch (error) {
      this.change({ phase: error instanceof Error && error.message === BRIDGE_OUTDATED ? "outdated" : "away" });
      // Connected and yet unread: start over, or nothing would ever ask again.
      if (this.socket && this.users > 0) {
        this.drop();
        this.later();
      }
    }
    this.flush();
  }

  private async readThread(threadId: string) {
    const reading = ++this.reading;
    this.threadSeq = null;
    try {
      const { thread, items, more, seq } = await this.world.ask("read", { threadId });
      if (reading !== this.reading) return;
      this.threadSeq = seq;
      this.change({ open: { id: threadId, items, more }, missing: null, threads: withThread(this.latest("threads"), thread) });
      this.release((event) => event.is === "item" || event.is === "more", seq);
    } catch (error) {
      if (reading !== this.reading) return;
      if (!(error instanceof CodeAway) && this.latest("phase") === "ready") this.change({ open: null, missing: threadId });
    }
    this.flush();
  }

  /** The thread in front: only its words are sent here. */
  watch = (threadId: string | null, again = false) => {
    if (threadId === this.watched && !again) return;
    if (threadId !== this.watched) {
      this.held = this.held.filter((event) => event.is !== "item" && event.is !== "more");
      this.threadSeq = null;
      this.reading += 1;
      this.set({ open: null, missing: null });
    }
    this.watched = threadId;
    this.tell({ watch: threadId });
  };

  /** The files and folders in front, each as the page knows it: the computer says when one is different. */
  show = (shown: { at: CodeAt; known: Record<string, string> } | null) => {
    this.shown = shown;
    this.tell({ files: shown });
  };

  private tell(words: object) {
    try {
      this.socket?.send(JSON.stringify(words));
    } catch {
      // Not open yet: it is told once it is.
    }
  }

  earlier = async () => {
    const open = this.view.open;
    const first = open?.items[0];
    if (!open?.more || !first) return;
    const { items, more } = await this.world.ask("read", { threadId: open.id, before: first.order });
    const now = this.view.open;
    if (now?.id === open.id && now.items[0]?.id === first.id) this.set({ open: { ...now, items: [...items, ...now.items], more } });
  };
}

export const codeStore = new CodeStore(world);
