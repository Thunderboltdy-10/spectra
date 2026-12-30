import type { ConvexReactClient } from "convex/react";
import { accountStorageScope } from "@/lib/account-storage-scope";
import { api } from "../../../../convex/_generated/api";
import { plainNo } from "../../../../shared/questions";
import { bridgeIsAway } from "../bridge/availability";
import { loadBridgeSession, loadBridgeStatusCache } from "../bridge/client";
import { fingerprint, type GoAhead } from "./go-ahead";
import { askCode, CodeAway } from "./projects/protocol";

/*
 * Before the person says something that can run on a computer of theirs, this
 * page tells that computer (docs/workspace/12-code.md, "From another device").
 * For a project's chat it waits for the answer, and a device that isn't let in
 * is asked to be. Any other chat only mentions it, in case the AI goes on into
 * a project: nobody waits there.
 */

const newWord = () => (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");
const afar = () => import("./projects/afar/computers");

/** This page is on that computer, and connected to Spectra for desktop there. */
export const onThisComputer = (computer: string) => Boolean(loadBridgeSession()) && (!computer || loadBridgeStatusCache()?.deviceId === computer);

/** Tells a computer that what comes next is the person's. `computer` is empty when nobody knows which. */
export async function aWordFor(computer: string): Promise<GoAhead> {
  const word = newWord();
  const id = await fingerprint(word);
  if (onThisComputer(computer)) {
    try {
      await askCode("go-ahead", { id }, { computer: null });
      return { word, computer };
    } catch (error) {
      if (!(error instanceof CodeAway) || !computer) throw error;
    }
  }
  if (computer) {
    await afar();
    await askCode("go-ahead", { id }, { computer });
  }
  return { word, computer };
}

const LET_IN = "spectra:code-let-in:v1";

/** The computers that let this device in, as they said last. */
function letInOn(): string[] {
  try {
    const { scope, computers } = JSON.parse(localStorage.getItem(LET_IN) ?? "{}") as { scope?: string | null; computers?: string[] };
    return scope === accountStorageScope() && Array.isArray(computers) ? computers : [];
  } catch {
    return [];
  }
}

export function noteLetIn(computer: string, trusted: boolean) {
  const others = letInOn().filter((one) => one !== computer);
  try {
    localStorage.setItem(LET_IN, JSON.stringify({ scope: accountStorageScope(), computers: trusted ? [...others, computer].slice(-4) : others }));
  } catch {
    // Not kept: a chat outside Code then can't open a project from this device.
  }
}

function mention(): GoAhead | undefined {
  const here = Boolean(loadBridgeSession()) && !bridgeIsAway();
  const there = letInOn();
  if (!here && !there.length) return undefined;
  const word = newWord();
  void fingerprint(word).then(async (id) => {
    if (here) void askCode("go-ahead", { id }, { computer: null }).catch(() => undefined);
    if (!there.length) return;
    const { computer } = await afar();
    for (const one of there) void computer(one).line.ask({ do: "go-ahead", id }, 15_000).catch(() => undefined);
  }).catch(() => undefined);
  return { word };
}

type Said = { action?: unknown; answer?: unknown; text?: unknown; threadId?: unknown; runId?: unknown };

/** Stopping and a plain no start nothing, so nobody has to be let in for them. */
const refuses = ({ action, answer, text }: Said, leave: boolean) => action === "cancel" || (action === "answer" && !text && plainNo(answer as Parameters<typeof plainNo>[0], leave));

const ASKED_MS = 5_000;

/** What a page is about to send to /api/spectra/run, with the go-ahead of the computer it may run on. */
export async function withGoAhead<T extends object>(convex: ConvexReactClient | undefined, body: T): Promise<T & { goAhead?: GoAhead }> {
  const said = body as Said;
  if (refuses(said, false)) return body;
  const about = typeof said.runId === "string" ? { runId: said.runId } : typeof said.threadId === "string" ? { threadId: said.threadId } : null;
  const project = convex && about
    ? await Promise.race([convex.query(api.codeProjects.worksOn, about).catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), ASKED_MS))])
    : null;
  if (project && refuses(said, project.leave)) return body;
  const goAhead = project ? await aWordFor(project.computerId) : mention();
  return goAhead ? { ...body, goAhead } : body;
}
