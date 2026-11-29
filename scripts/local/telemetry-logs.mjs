#!/usr/bin/env node
/*
 * Local stand-in for Convex's log stream (workers/telemetry/README.md): a local
 * backend has no webhook log stream, so this reads `convex logs --jsonl` and
 * posts the same signed events to the telemetry Worker's /convex.
 *
 *   node scripts/local/telemetry-logs.mjs [--instance 8]
 *
 * Reads the instance's Convex admin env from .spectra-local/cvx<N>.env, the
 * Worker's address from TELEMETRY_URL (default http://127.0.0.1:8790) and the
 * signing secret from workers/telemetry/.dev.vars.
 */
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseEnv } from "node:util";

const root = resolve(import.meta.dirname, "../..");
const instanceAt = process.argv.indexOf("--instance");
const instance = instanceAt > 0 ? process.argv[instanceAt + 1] : process.env.SPECTRA_LOCAL_INSTANCE ?? "8";
const convexEnv = parseEnv(readFileSync(resolve(root, `.spectra-local/cvx${instance}.env`), "utf8"));
const workerVars = parseEnv(readFileSync(resolve(root, "workers/telemetry/.dev.vars"), "utf8"));
const secret = workerVars.CONVEX_LOG_SECRET;
const target = `${(process.env.TELEMETRY_URL ?? "http://127.0.0.1:8790").replace(/\/$/, "")}/convex`;
if (!secret) throw new Error("CONVEX_LOG_SECRET is missing from workers/telemetry/.dev.vars");

/** One `convex logs --jsonl` completion as the log stream's events. */
export function streamEventsOf(entry) {
  if (entry?.kind !== "Completion" || !entry.requestId) return [];
  const at = Math.round(Number(entry.timestamp ?? Date.now() / 1000) * 1000);
  const fn = {
    type: String(entry.udfType ?? "").toLowerCase().replace("httpaction", "http_action"),
    path: entry.identifier,
    cached: entry.cachedResult === true,
    request_id: entry.requestId,
  };
  const consoleEvents = (entry.logLines ?? []).flatMap((line) => {
    const messages = typeof line === "string" ? [line] : Array.isArray(line?.messages) ? line.messages : [];
    return messages.map((message) => ({ topic: "console", timestamp: at, function: fn, message: String(message) }));
  });
  const usage = entry.usageStats ?? {};
  return [
    ...consoleEvents,
    {
      topic: "function_execution",
      timestamp: at,
      function: fn,
      execution_time_ms: Number(entry.executionTime ?? 0) * 1000,
      run_reason: entry.caller === "Cron" ? "cron" : entry.caller === "Scheduler" ? "scheduler" : undefined,
      usage: {
        database_io_read_bytes: usage.databaseIoReadBytes ?? usage.databaseReadBytes ?? 0,
        database_io_write_bytes: usage.databaseIoWriteBytes ?? usage.databaseWriteBytes ?? 0,
        network_egress_bytes: usage.networkEgressBytes ?? 0,
        action_memory_used_mb: usage.memoryUsedMb ?? 0,
      },
    },
  ];
}

let batch = [];
async function send() {
  if (batch.length === 0) return;
  const body = JSON.stringify(batch);
  batch = [];
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  try {
    const response = await fetch(target, { method: "POST", headers: { "Content-Type": "application/json", "x-webhook-signature": `sha256=${signature}` }, body });
    if (!response.ok) process.stderr.write(`[telemetry-logs] the Worker answered ${response.status}\n`);
  } catch (error) {
    process.stderr.write(`[telemetry-logs] not sent: ${error instanceof Error ? error.message : String(error)}\n`);
  }
}

const child = spawn(process.execPath, [resolve(root, "node_modules/convex/bin/main.js"), "logs", "--jsonl", "--success"], {
  cwd: root,
  env: { ...process.env, CONVEX_SELF_HOSTED_URL: convexEnv.CONVEX_SELF_HOSTED_URL, CONVEX_SELF_HOSTED_ADMIN_KEY: convexEnv.CONVEX_SELF_HOSTED_ADMIN_KEY },
  stdio: ["ignore", "pipe", "inherit"],
});
createInterface({ input: child.stdout }).on("line", (line) => {
  if (!line.startsWith("{")) return;
  try {
    batch.push(...streamEventsOf(JSON.parse(line)));
  } catch {
    // Not an event.
  }
});
setInterval(send, 2_000);
process.stdout.write(`Forwarding instance ${instance}'s Convex logs to ${target}\n`);
child.on("exit", async (code) => {
  await send();
  process.exit(code ?? 0);
});
