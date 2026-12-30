import "server-only";

import { ConvexClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { convexMutation, convexQuery, convexToken } from "@/lib/convex-server";
import { deviceStoreCall } from "@/lib/device-store";
import { getConvexUrl } from "@/lib/env";
import {
  DESKTOP_ASKED_AFTER_MS,
  DESKTOP_SOON_MS,
  DESKTOP_WITHIN_MS,
  MOST_FILES,
  DEVICE_JOBS,
  nobodyThere,
  QUIET_MS,
  TAKEN_SOON_MS,
  TAKEN_WITHIN_MS,
  type DeviceFile,
  type DeviceJobKind,
  type DeviceJobState,
} from "../../../../shared/device-jobs";
import type { Ran } from "../../../../shared/ran";
import type { DeviceAnswer, DeviceAsk } from "./types";

/*
 * A run's side of a job on the person's device (shared/device-jobs.ts): it asks,
 * waits without asking again, and reads the answer as anything from outside.
 */

type Standing = { state: DeviceJobState; turn: number; where?: string; heardAt?: number; startedAt?: number } | null;
type Outcome = { state: DeviceJobState; answer?: string; error?: string; where?: string; ms: number; files: DeviceFile[] } | null;

const followJob = makeFunctionReference<"query", { id: string }, Standing>("deviceJobs:follow");
const over = (standing: Standing) => !standing || standing.state === "done" || standing.state === "failed" || standing.state === "stopped";

/** Files that go along, put where the device can read them. */
async function sendAlong(files: NonNullable<DeviceAsk["files"]>, signal: AbortSignal) {
  if (!files.length) return [];
  if (files.length > MOST_FILES) throw new Error(`DEVICE_JOB_TOO_LARGE: At most ${MOST_FILES} files go into one step.`);
  const places = await convexMutation<object, string[]>("deviceJobs:places", { count: files.length });
  return Promise.all(files.map(async ({ name, mediaType, bytes }, at) => {
    const sent = await fetch(places[at]!, { method: "POST", headers: { "Content-Type": mediaType }, body: new Uint8Array(bytes), signal });
    if (!sent.ok) throw new Error("DEVICE_JOB_FILE: A file couldn't be handed to the device.");
    return { name, mediaType, storageId: ((await sent.json()) as { storageId: string }).storageId };
  }));
}

/** Opens Spectra for desktop's own page for this, out of sight. False when no computer of theirs is on with it. */
async function askDesktop(accountId: string | undefined) {
  if (!accountId) return false;
  return deviceStoreCall<{ coming?: boolean }>(accountId, "atWork", {}, 5_000).then(({ coming }) => coming === true, () => false);
}

/** Waits for the job to end. Convex tells of each change; the only clock here is for a job nobody has. */
function waitFor(id: string, input: { kind: DeviceJobKind; accountId?: string; until: number; signal: AbortSignal; shouldHandOn?: () => boolean; onTaken?: (where: string) => void }) {
  return new Promise<"over" | "nobody" | "stopped" | "later">((resolve) => {
    const client = new ConvexClient(getConvexUrl());
    client.setAuth(convexToken());
    const asked = Date.now();
    const { elsewhere } = DEVICE_JOBS[input.kind];
    const [taken, come] = elsewhere ? [TAKEN_SOON_MS, DESKTOP_SOON_MS] : [TAKEN_WITHIN_MS, DESKTOP_WITHIN_MS];
    let standing: Standing | undefined;
    let toldOf = "";
    let desktop: "unasked" | "asked" | "coming" | "away" = "unasked";
    /** Since when nobody has had it. */
    let freeSince = asked;
    let handedOn = 0;
    const finish = (how: "over" | "nobody" | "stopped" | "later") => {
      clearInterval(clock);
      input.signal.removeEventListener("abort", onStop);
      void client.close().catch(() => undefined);
      resolve(how);
    };
    const onStop = () => finish("stopped");
    const look = () => {
      const now = Date.now();
      if (standing !== undefined && over(standing)) return finish("over");
      if (now >= input.until) return finish("over");
      if (input.shouldHandOn?.()) return finish("later");
      if (standing?.state === "doing") {
        if (standing.where && standing.where !== toldOf) input.onTaken?.((toldOf = standing.where));
        if (now - (standing.heardAt ?? now) > QUIET_MS && now - handedOn > QUIET_MS) {
          handedOn = now;
          void convexMutation("deviceJobs:handOn", { id, turn: standing.turn }).catch(() => undefined);
        }
        return;
      }
      // Waiting: a page takes it at once when there is one, else the desktop app is asked to come.
      const free = now - freeSince;
      if (desktop === "unasked" && free >= DESKTOP_ASKED_AFTER_MS) {
        desktop = "asked";
        void askDesktop(input.accountId).then((coming) => {
          desktop = coming ? "coming" : "away";
        });
      }
      if (free >= (desktop === "coming" ? come : taken)) finish("nobody");
    };
    const clock = setInterval(look, 500);
    client.onUpdate(followJob, { id }, (next) => {
      if (next?.state === "waiting" && standing?.state === "doing") {
        freeSince = Date.now();
        desktop = "unasked";
      }
      standing = next;
      look();
    });
    if (input.signal.aborted) return onStop();
    input.signal.addEventListener("abort", onStop, { once: true });
  });
}

/** Asks the person's device to do one job. It never throws for what the device did or didn't: that is in the answer. */
export async function askDevice(ask: DeviceAsk, caller: { key: string; threadId?: string; accountId?: string; signal: AbortSignal; shouldHandOn?: () => boolean }): Promise<DeviceAnswer> {
  const { kind, title } = ask;
  const files = await sendAlong(ask.files ?? [], caller.signal);
  const { id, until } = await convexMutation<object, { id: string; until: number }>("deviceJobs:ask", {
    key: caller.key,
    kind,
    title,
    input: JSON.stringify(ask.input ?? null),
    files,
    ...(caller.threadId ? { threadId: caller.threadId } : {}),
  });
  const how = await waitFor(id, { kind, until, ...caller, ...(ask.onTaken ? { onTaken: ask.onTaken } : {}) });
  if (how === "later") return { ok: false, why: "later", message: "" };
  const close = () => convexMutation("deviceJobs:close", { id }).catch(() => undefined);
  if (how === "stopped") {
    void close();
    caller.signal.throwIfAborted();
  }
  if (how === "nobody") {
    // Closed first: a page that took it this very moment is stopped, and its answer isn't used.
    await close();
    return { ok: false, why: "nobody", message: nobodyThere(kind) };
  }
  const outcome = await convexQuery<object, Outcome>("deviceJobs:outcome", { id });
  if (!outcome) {
    await close();
    return { ok: false, why: "failed", message: "It took too long on the person's device and was stopped." };
  }
  const about = { ...(outcome.where ? { where: outcome.where } : {}), ms: outcome.ms };
  if (outcome.state !== "done") return { ok: false, why: "failed", message: outcome.error ?? "It didn't work on the person's device.", ...about };
  let answer: unknown;
  try {
    answer = JSON.parse(outcome.answer ?? "null");
  } catch {
    return { ok: false, why: "failed", message: "The person's device sent something unreadable.", ...about };
  }
  const brought = await Promise.all(outcome.files.map(async ({ name, mediaType, url }) => {
    const response = await fetch(url, { signal: caller.signal });
    if (!response.ok) throw new Error("DEVICE_JOB_FILE: What the device made couldn't be read.");
    return { name, mediaType, bytes: Buffer.from(await response.arrayBuffer()) };
  }));
  return { ok: true, answer, files: brought, ...about };
}

/**
 * The one way a run's tool asks (ConvexHarnessBackend.device). What ran is noted for the
 * list in Settings, whether it worked or not; a job nobody could take is not something that ran.
 */
export async function onDevice(ask: DeviceAsk, caller: { key: string; threadId?: string; signal: AbortSignal; shouldHandOn?: () => boolean }): Promise<DeviceAnswer> {
  const me = await convexQuery<object, { accountId?: string } | null>("identity:me", {}).catch(() => null);
  const answer = await askDevice(ask, { ...caller, ...(me?.accountId ? { accountId: me.accountId } : {}) });
  if (!answer.ok && answer.why !== "failed") return answer;
  const wrong = answer.ok ? ask.failed?.(answer) : answer.message;
  const ran: Ran = {
    kind: ask.kind,
    title: ask.title,
    ok: wrong === undefined,
    ...(answer.where ? { where: answer.where } : {}),
    ...(answer.ms ? { ms: answer.ms } : {}),
    ...(ask.code ? { code: ask.code.text, language: ask.code.language } : {}),
    ...(ask.reads?.length ? { read: ask.reads } : {}),
    ...(answer.ok && ask.said ? { out: ask.said(answer) } : {}),
    ...(wrong === undefined ? {} : { error: wrong }),
  };
  await convexMutation("ran:note", { ran: [{ ...ran, key: caller.key, ...(caller.threadId ? { threadId: caller.threadId } : {}) }] }).catch(() => undefined);
  return { ...answer, ran };
}
