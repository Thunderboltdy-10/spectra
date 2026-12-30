"use client";

import { useEffect, useRef, useState } from "react";
import { useConvex, useConvexAuth, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { DEVICE_JOBS, STILL_EVERY_MS, type DeviceFile, type DeviceJobKind, type DeviceWork } from "../../../../shared/device-jobs";
import { spectraDesktop } from "../desktop/desktop";
import { isPhone } from "../shell/phone";
import { DEVICE_JOB_HANDLERS, NotOnThisDevice, type DeviceJobResult } from "./kinds";
import { thisDeviceName } from "./device-name";

/*
 * This page does jobs for the person's runs (convex/deviceJobs.ts). It hears of
 * one the moment it is asked, and the best placed page takes it first: Spectra
 * for desktop, then the page being looked at, then one in the background, a
 * phone last.
 */

type Convex = ReturnType<typeof useConvex>;
type Held = { id: Id<"deviceJobs">; holder: string; turn: number };

/** This page, for as long as it is open. */
const HOLDER = typeof crypto !== "undefined" ? crypto.randomUUID() : "server";
const RELEASE_ADDRESS = "/api/spectra/device-jobs";

/** How long this page lets a better placed one go first. */
function standsBack() {
  if (spectraDesktop()) return 0;
  return (document.visibilityState === "visible" ? 250 : 900) + (isPhone() ? 700 : 0);
}

class TookTooLong extends Error {}

const words = (error: unknown) => (error instanceof Error && error.message ? error.message : "It didn't work on this device.");

async function sendBack(convex: Convex, held: Held, files: NonNullable<DeviceJobResult["files"]>) {
  if (!files.length) return [];
  const places = await convex.mutation(api.deviceJobs.places, { count: files.length, job: held });
  if (places.length !== files.length) throw new Error("The run has gone on without this.");
  return Promise.all(files.map(async ({ name, mediaType, bytes }, at) => {
    const sent = await fetch(places[at]!, { method: "POST", headers: { "Content-Type": mediaType }, body: bytes as BodyInit });
    if (!sent.ok) throw new Error("What was made couldn't be sent back.");
    return { name, mediaType, storageId: ((await sent.json()) as { storageId: Id<"_storage"> }).storageId };
  }));
}

/** One job, from its start to its answer. */
async function work(convex: Convex, job: DeviceWork, held: Held, stop: AbortController) {
  // The run may stop it, or give it to another page: then nothing of it goes on here.
  const watch = convex.watchQuery(api.deviceJobs.mine, held);
  const unwatch = watch.onUpdate(() => {
    try {
      if (watch.localQueryResult() === false) stop.abort();
    } catch {
      // Signed out meanwhile: the run hands the job on by itself.
    }
  });
  const still = setInterval(() => void convex.mutation(api.deviceJobs.still, held).then((on) => on || stop.abort(), () => undefined), STILL_EVERY_MS);
  const late = setTimeout(() => stop.abort(new TookTooLong("That took too long and was stopped.")), Math.min(DEVICE_JOBS[job.kind].workMs, job.until - Date.now()));
  const stopped = new Promise<never>((_, reject) => stop.signal.addEventListener("abort", () => reject(stop.signal.reason), { once: true }));
  stopped.catch(() => undefined);
  try {
    const handler = await DEVICE_JOB_HANDLERS[job.kind]!();
    const read = async (file: DeviceFile) => {
      const response = await fetch(file.url, { signal: stop.signal });
      if (!response.ok) throw new Error(`${file.name} couldn't be read.`);
      return new Uint8Array(await response.arrayBuffer());
    };
    const made = await Promise.race([handler({ id: job.id, title: job.title, input: job.input, files: job.files, read, signal: stop.signal }), stopped]);
    const files = await Promise.race([sendBack(convex, held, made.files ?? []), stopped]);
    await convex.mutation(api.deviceJobs.answer, { ...held, answer: JSON.stringify(made.answer ?? null), files });
  } catch (error) {
    if (error instanceof NotOnThisDevice) await convex.mutation(api.deviceJobs.letGo, held).catch(() => undefined);
    // Stopped by the run, or this page is closing and hands the job on: an answer now would end it for the next page.
    else if (!stop.signal.aborted || stop.signal.reason instanceof TookTooLong) await convex.mutation(api.deviceJobs.answer, { ...held, error: words(error), files: [] }).catch(() => undefined);
  } finally {
    unwatch();
    clearInterval(still);
    clearTimeout(late);
  }
}

export function DeviceJobsMount() {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const waiting = useQuery(api.deviceJobs.open, isAuthenticated ? {} : "skip");
  /** Jobs this page is about to take or has at hand. */
  const mine = useRef(new Map<string, { stop: AbortController; held?: Held }>());
  // What needs a page in view was passed over while this one was hidden.
  const [views, setViews] = useState(0);
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") setViews((count) => count + 1);
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);

  useEffect(() => {
    const holding = mine.current;
    for (const { id, turn, kind } of waiting ?? []) {
      const key = `${id}:${turn}`;
      if (holding.has(key) || !DEVICE_JOB_HANDLERS[kind as DeviceJobKind]) continue;
      if (DEVICE_JOBS[kind].seen && document.visibilityState !== "visible") continue;
      const stop = new AbortController();
      const entry: { stop: AbortController; held?: Held } = { stop };
      holding.set(key, entry);
      setTimeout(async () => {
        try {
          const job = await convex.mutation(api.deviceJobs.take, { id, turn, holder: HOLDER, where: thisDeviceName() });
          if (!job) return;
          entry.held = { id, holder: HOLDER, turn: job.turn };
          await work(convex, job, entry.held, stop);
        } catch {
          // It is still waiting, or somebody else has it.
        } finally {
          holding.delete(key);
        }
      }, standsBack());
    }
  }, [convex, views, waiting]);

  useEffect(() => {
    // The page goes: what it was doing is handed on at once, by a request that outlives it.
    const leave = () => {
      for (const { held, stop } of mine.current.values()) {
        if (held) void fetch(RELEASE_ADDRESS, { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify(held) }).catch(() => undefined);
        stop.abort();
      }
      mine.current.clear();
    };
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, []);

  return null;
}
