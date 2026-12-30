import { createHmac } from "node:crypto";
import { connectorGateway } from "@/lib/connectors/gateway";
import type { ModelBackendAnswer } from "../../../../../shared/model-backend";
import { anthropicOn, type FailureReason } from "./anthropic";
import { traceEvent } from "./run-trace";

/*
 * Which model does a job (docs/ai/HARNESS.md, "Which model answers"). People
 * and the model itself only ever know Spectra AI.
 */

/**
 * "answer": Spectra AI speaks to somebody or thinks for them: chats, helpers,
 * schedules, marking a quiz, making and trying an agent. "small": bookkeeping
 * nobody reads as an answer: names, notes, summaries, sorting mail, the simple
 * helper.
 */
export type Job = "answer" | "small";
export type Backend = "anthropic" | "openrouter";

export const backendFor = (job: Job): Backend => (job === "answer" && anthropicOn() ? "anthropic" : "openrouter");

/*
 * When Anthropic can't answer, everything goes to OpenRouter for a while. That
 * is kept in Convex (modelBackends.ts), so every worker knows and only one of
 * them asks again when the while is over. A worker looks there twice a minute
 * at most; what it finds out itself counts at once.
 */
const LOOK_AGAIN_MS = 30_000;
/** Convex didn't say: what this worker knows itself is good for this long. */
const ALONE_MS = 60_000;

let known: { open: boolean; until: number; /** Asked again after a while: how it goes is news. */ trying?: true } | null = null;
let looking: Promise<boolean> | null = null;
export const forgetBackend = () => {
  known = null;
  looking = null;
};

/** The key by a mark, so a new one is tried at once. It can't be read back from it. */
function keyMark() {
  const secret = process.env.SPECTRA_COLLAB_BRIDGE_KEY?.trim() ?? "";
  return createHmac("sha256", secret).update(`spectra-model-key:${process.env.ANTHROPIC_API_KEY?.trim() ?? ""}`).digest("base64url").slice(0, 12);
}

const tell = (payload: Record<string, unknown>) => connectorGateway<ModelBackendAnswer>("model", { ...payload, key: keyMark() });

/** Whether Anthropic is to be asked now. Never throws, and never waits long. */
export async function anthropicOpen(): Promise<boolean> {
  if (!anthropicOn()) return false;
  if (known && Date.now() < known.until) return known.open;
  looking ??= Promise.race([
    tell({ action: "ask" }).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
  ]).then((answer) => {
    looking = null;
    const open = answer ? answer.open : (known?.open ?? true);
    known = { open, until: Date.now() + LOOK_AGAIN_MS, ...(answer?.trying ? { trying: true } : {}) };
    return open;
  });
  return looking;
}

/** Only these say something about the maker. The others are about one request. */
const CLOSES: ReadonlySet<FailureReason> = new Set(["credit", "spend_limit", "busy", "outage", "key"]);

/** It didn't answer. Told to every worker when the next request would go the same way. */
export async function anthropicFailed(reason: FailureReason, detail: { status?: number; requestId?: string; retryAfterMs?: number }) {
  traceEvent("model.fell_over", { reason, ...detail });
  // For whoever runs Spectra: the reason and the maker's own number of the request, never what was said.
  console.warn(`[spectra-ai] The first model didn't answer: ${reason}${detail.status ? ` ${detail.status}` : ""}${detail.requestId ? ` ${detail.requestId}` : ""}`);
  if (!CLOSES.has(reason) && reason !== "request") return;
  if (CLOSES.has(reason)) known = { open: false, until: Date.now() + ALONE_MS };
  await tell({ action: "failed", reason, ...(detail.status ? { status: detail.status } : {}), ...(detail.retryAfterMs ? { retryAfterMs: detail.retryAfterMs } : {}) }).catch(() => null);
}

/** It answered. Only news where it had been left alone. */
export function anthropicAnswered() {
  if (!known || (known.open && !known.trying)) return;
  known = { open: true, until: Date.now() + LOOK_AGAIN_MS };
  void tell({ action: "answered" }).catch(() => null);
}
