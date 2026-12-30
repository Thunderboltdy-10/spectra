import { v } from "convex/values";
import { ONLY_SERVER, isServerMark } from "../shared/from-server";

/** Beside the arguments of a function only Spectra's server may call (shared/from-server.ts). */
export const vServerMark = { server: v.optional(v.string()) };

/**
 * Refuses a page. A deployment without the key can't hand a run to a worker
 * either (executionScheduler.ts), so there is nothing to keep apart: tests.
 */
export async function onlyServer(name: string, mark: string | undefined) {
  if (!ONLY_SERVER.has(name)) throw new Error(`${name} is missing in shared/from-server.ts.`);
  const key = process.env.SPECTRA_COLLAB_BRIDGE_KEY?.trim();
  if (key && !(await isServerMark(key, name, mark))) throw new Error("ONLY_SERVER: Only Spectra itself does this.");
}
