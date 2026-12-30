"use client";

import { BRIDGE_WS_ORIGIN } from "../../../../../shared/bridge-port";
import { BRIDGE_OUTDATED, loadBridgeSession } from "../../bridge/client";
import { askCode, askWork, type CodeAt, type CodeAbout, type CodeApp, type CodeEvent, type CodeProject } from "./protocol";

/*
 * What the page knows, kept current by one socket to this computer. The
 * projects are read whole and then added to: every event carries its number,
 * so one that is already in what was read is left out. A dropped socket reads again.
 */

export type CodeView = {
  phase: "starting" | "ready" | "away" | "outdated";
  projects: readonly CodeProject[];
  /** What each project is, once this computer has looked. */
  kinds: Readonly<Record<string, CodeAbout>>;
  /** Their apps, those that run and those that ended while this page was open. */
  apps: Readonly<Record<string, CodeApp>>;
};

export type SocketLike = Pick<WebSocket, "send" | "close"> & {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
};

export type CodeWorld = {
  ask: typeof askCode;
  work: typeof askWork;
  socket: () => SocketLike | null;
  session: () => string | null;
  /** False where something else says when to try again. */
  again?: false;
};

const world: CodeWorld = {
  ask: askCode,
  work: askWork,
  socket: () => new WebSocket(`${BRIDGE_WS_ORIGIN}/v1/code/live`),
  session: loadBridgeSession,
};

export const EMPTY_VIEW: CodeView = { phase: "starting", projects: [], kinds: {}, apps: {} };

export class CodeStore {
  private view = EMPTY_VIEW;
  private listeners = new Set<() => void>();
  private socket: SocketLike | null = null;
  private shown: { at: CodeAt; known: Record<string, string> } | null = null;
  /** Told when files on the page changed on the computer. */
  onFiles: ((at: string, now: Record<string, string>) => void) | null = null;
  private users = 0;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Up to where the projects were read. Null while they are being read. */
  private listSeq: number | null = null;
  private held: CodeEvent[] = [];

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
      if (this.world.again === false) return this.set({ phase: "away" });
      // An older Spectra for desktop has no such socket; asking says which it is.
      if (this.view.phase !== "ready" || this.tries > 0) void this.readLists();
      this.later();
    };
  }

  private later() {
    clearTimeout(this.timer);
    if (this.world.again === false) return;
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
        if (this.shown) this.tell({ files: this.shown });
        return;
      case "files":
        this.onFiles?.(event.at, event.now);
        return;
      case "missed":
        void this.readLists();
        return;
      default:
        if (this.listSeq === null) this.held.push(event);
        else if (event.seq > this.listSeq) this.apply(event);
    }
  }

  private apply(event: CodeEvent) {
    switch (event.is) {
      case "project":
        return this.change({ projects: [...this.latest("projects").filter((project) => project.id !== event.project.id), event.project] });
      case "project-gone":
        return this.change({ projects: this.latest("projects").filter((project) => project.id !== event.projectId) });
      case "app": {
        const { [event.projectId]: _before, ...others } = this.latest("apps");
        return this.change({ apps: event.app ? { ...others, [event.projectId]: event.app } : others });
      }
    }
  }

  private release(after: number) {
    const ready = this.held;
    this.held = [];
    for (const event of ready) if ("seq" in event && event.seq > after) this.apply(event);
  }

  private async readLists() {
    this.listSeq = null;
    try {
      const { projects, seq } = await this.world.ask("state", {});
      this.listSeq = seq;
      this.change({ phase: "ready", projects });
      this.release(seq);
      void this.readApps();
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

  /** What the projects are and which run. An older Spectra for desktop doesn't know, and the page does without. */
  readApps = async () => {
    const got = await this.world.work("apps", {}).catch(() => null);
    if (!got || this.view.phase !== "ready") return;
    // One that ended while the page was looking keeps what it said last.
    const ended = Object.fromEntries(Object.entries(this.view.apps).filter(([id, app]) => !got.live[id] && (app.state === "ended" || app.state === "failed")));
    this.set({ kinds: got.kinds, apps: { ...ended, ...got.live } });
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
}

export const codeStore = new CodeStore(world);
