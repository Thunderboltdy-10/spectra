"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { accountStorageRevision } from "@/lib/account-storage-scope";
import { recheckAgentRuntime } from "../../../ai/use-agent-runtime";
import { noteLetIn } from "../../say";
import { CodeAway, projectAsked, setAfarWay, type AskOptions, type CodeEvent } from "../protocol";
import { codeStore, CodeStore, EMPTY_VIEW, type CodeView, type SocketLike } from "../store";
import { askToBeLetIn } from "./letting-in";
import { AfarLine, type LinePhase } from "./line";

/*
 * The person's other computers, as this page works with them. A project is
 * asked about where it is: on this computer first, and otherwise on the one
 * that said it has it.
 */

/** `trusted`: this device is let in there. Null until that computer said. */
export type AfarView = { phase: LinePhase; trusted: boolean | null; code: CodeView };

/** Safe to ask twice: nothing there changes by it. */
const ONLY_READS = new Set(["state", "list", "find", "open", "rules", "terminals", "computer-usage", "devices", "apps", "app", "repo", "changes", "patch", "folders"]);

const told = (events: CodeEvent[]) => ({ data: JSON.stringify(events) }) as MessageEvent;

class Computer {
  readonly line: AfarLine;
  readonly store: CodeStore;
  view: AfarView;

  constructor(readonly id: string, changed: () => void) {
    const line = (this.line = new AfarLine(id));
    let socket: SocketLike | null = null;
    this.store = new CodeStore({
      ask: ((what: string, input: object) => ask(id, { do: what, ...input })) as never,
      work: ((what: string, input: object) => ask(id, { do: "work", ask: { do: what, ...input } })) as never,
      session: () => (line.phase === "ready" ? id : null),
      // The line is there already, and says itself when it isn't any more.
      again: false,
      socket: () => {
        const mine: SocketLike = { onopen: null, onmessage: null, onclose: null, send: (words) => line.tell(JSON.parse(String(words)) as object), close: () => { if (socket === mine) socket = null; } };
        socket = mine;
        queueMicrotask(() => mine.onmessage?.(told([{ is: "ready" }])));
        return mine;
      },
    });
    this.view = { phase: "joining", trusted: null, code: EMPTY_VIEW };
    const look = () => {
      this.view = { phase: line.phase, trusted: line.trusted, code: this.store.now() };
      for (const project of this.view.code.projects) whereOf.set(project.id, id);
      changed();
    };
    this.store.onFiles = (at, now) => filesMoved?.(at, now);
    this.store.subscribe(look);
    line.onTrusted = (trusted) => {
      noteLetIn(id, trusted);
      look();
    };
    line.onEvents = (events) => socket?.onmessage?.(told(events));
    line.onPhase = (phase) => {
      // It came or went, and its models with it.
      if (phase !== "joining") void recheckAgentRuntime();
      if (phase === "ready") this.store.retry();
      else socket?.onclose?.({} as CloseEvent);
      look();
    };
  }

  follow = () => {
    const [line, store] = [this.line.follow(), this.store.follow()];
    return () => { store(); line(); };
  };
  retry = () => (this.line.phase === "ready" ? this.store.retry() : this.line.retry());
}

let filesMoved: CodeStore["onFiles"] = null;
/** Told when files on the page changed on another computer. */
export const onAfarFiles = (told: CodeStore["onFiles"]) => void (filesMoved = told);

const whereOf = new Map<string, string>();
const computers = new Map<string, Computer>();
const listeners = new Set<() => void>();
let version = 0;
let revision: string | undefined;

function changed() {
  version += 1;
  for (const listener of listeners) listener();
}

/** Who is signed in decides which computers there are. */
function mine() {
  const now = accountStorageRevision();
  if (revision !== now) {
    revision = now;
    for (const one of computers.values()) one.line.end();
    computers.clear();
    whereOf.clear();
  }
  return computers;
}

export function computer(id: string): Computer {
  const all = mine();
  let one = all.get(id);
  if (!one) all.set(id, (one = new Computer(id, changed)));
  return one;
}

/** The other computer a project is on, or null when it is on this one. */
export function computerOf(projectId: string | undefined): string | null {
  if (!projectId || codeStore.now().projects.some((project) => project.id === projectId)) return null;
  mine();
  return whereOf.get(projectId) ?? null;
}

/** The project as the page knows it, wherever it is. */
export const projectNow = (projectId: string) => {
  const id = computerOf(projectId);
  return (id ? computer(id).store : codeStore).now().projects.find((project) => project.id === projectId);
};

export const storeOf = (projectId: string | undefined) => {
  const id = computerOf(projectId);
  return id ? computer(id).store : codeStore;
};

async function ask(id: string, asked: { do: string } & Record<string, unknown>, ms = 30_000): Promise<unknown> {
  const { line } = computer(id);
  const what = asked.do === "work" ? (asked.ask as { do: string }).do : asked.do;
  const say = async () => {
    try {
      return await line.ask<{ needs?: string } | null>(asked, ms);
    } catch (error) {
      // The line broke under a question that changes nothing: it is asked once more on the next one.
      if (error instanceof CodeAway && ONLY_READS.has(what) && line.phase === "joining") return await line.ask<{ needs?: string } | null>(asked, ms);
      throw error;
    }
  };
  const got = await say();
  if (got?.needs !== "trust") return got;
  await askToBeLetIn(id, line);
  return await say();
}

setAfarWay((what, input, { computer: named }: AskOptions) => {
  const id = named === undefined ? computerOf(projectAsked(input)) : named;
  return id ? ask(id, { do: what, ...input }, what === "work" || what === "open-terminal" ? 90_000 : undefined) : null;
});

/** Follows these computers while something shows them, and the page is in front. `seen`: when each last said it is there. */
export function useComputers(wanted: ReadonlyArray<{ id: string; seen: number }>): ReadonlyMap<string, AfarView> {
  const ids = wanted.map((one) => one.id).join(" ");
  useEffect(() => {
    if (!ids) return;
    const all = ids.split(" ").map(computer);
    const leave = all.map((one) => one.follow());
    const again = () => document.visibilityState === "visible" && all.forEach((one) => one.line.retry());
    document.addEventListener("visibilitychange", again);
    window.addEventListener("online", again);
    window.addEventListener("focus", again);
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("online", again);
      window.removeEventListener("focus", again);
      for (const go of leave) go();
    };
  }, [ids]);
  // It has just told Spectra that it is there: that is the moment to try.
  const seen = wanted.map((one) => `${one.id}:${one.seen}`).join(" ");
  useEffect(() => {
    for (const one of seen ? seen.split(" ") : []) {
      const { line } = computer(one.slice(0, one.lastIndexOf(":")));
      if (line.phase === "off" || line.phase === "asleep") line.retry();
    }
  }, [seen]);
  const at = useSyncExternalStore(subscribe, () => version, () => 0);
  return useMemo(() => {
    void at;
    return new Map(ids ? ids.split(" ").map((id) => [id, computer(id).view] as const) : []);
  }, [at, ids]);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
