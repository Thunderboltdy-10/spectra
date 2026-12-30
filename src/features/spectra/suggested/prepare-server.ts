import "server-only";
import { createHash } from "node:crypto";
import { readRunPreferences } from "@/app/api/spectra/run/harness/environment";
import { ConvexHarnessBackend } from "@/app/api/spectra/run/harness/convex-backend";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { canSuggestIn } from "../../../../shared/suggested-edits";
import { isAuthoredType, readAuthored } from "../ai/harness/authoring";
import { callSpectraModel } from "../ai/harness/model";
import { countedSideWork, mayUseAi } from "../ai/side-usage";
import { prepareMessages, readPrepared, type PrepareWork } from "./prepare";

type ToPrepare = PrepareWork & { workUnitId: string; artifactId: string; mark?: string; sources: Array<{ artifactId: string; role: string }> };
type Run = { clerkId: string; timeZone: string; signal: AbortSignal; /** The queue's run (convex/backgroundWork.ts). */ lease: string };

/** Works read by the AI at the same time. */
const SIDE_BY_SIDE = 3;

/**
 * Works ahead on every work of someone's that changed since the last time, as
 * them: one model call each, at low effort. What it finds waits in the artifact.
 */
export async function prepareWork(run: Run) {
  const preferences = await readRunPreferences(run.clerkId);
  if (!preferences.prepareWork || preferences.permissions.rows.library === "off") return 0;
  const readAt = Date.now();
  const { works, more } = await convexQuery<{ now: number }, { works: ToPrepare[]; more: boolean }>("suggestedEdits:toPrepare", { now: readAt });
  if (!works.length || !(await mayUseAi())) return 0;
  let offered = 0;
  let failed: unknown;
  const left = [...works];
  await Promise.all(
    Array.from({ length: SIDE_BY_SIDE }, async () => {
      for (let next = left.shift(); next; next = left.shift()) {
        try {
          const added = await prepareOne(next, readAt, run);
          offered += added;
        } catch (error) {
          failed = error;
          console.warn("[spectra:prepare]", error instanceof Error ? `${error.name}: ${error.message}` : error);
        }
      }
    }),
  );
  // One that failed is tried again with the queue's own patience; the others are done.
  if (failed) throw failed;
  if (more) await convexMutation("backgroundWork:news", { kind: "prepare" });
  return offered;
}

async function prepareOne(found: ToPrepare, readAt: number, { clerkId, timeZone, signal, lease }: Run) {
  const backend = new ConvexHarnessBackend({ actorClerkId: clerkId, runId: "", executionId: "", prompt: "", timeZone });
  const read = (id: string) => backend.getArtifact(id, signal).catch(() => null);
  const [current, ...sources] = await Promise.all([read(found.artifactId), ...found.sources.map((source) => read(source.artifactId))]);
  if (!current?.canEdit || !canSuggestIn(current.type)) return 0;
  const type = current.type;
  const material = sources.flatMap((source, at) => (source && isAuthoredType(source.type) ? [{ title: source.title, role: found.sources[at]!.role, text: readAuthored(source.type, source.content) }] : []));
  // A save that says the same, or a work only looked at, needs no AI.
  const mark = createHash("sha256").update(JSON.stringify([current.title, readAuthored(type, current.content), found.work, found.heard, material])).digest("hex").slice(0, 40);
  if (mark === found.mark) {
    await convexMutation("suggestedEdits:lookedOver", { artifactId: found.artifactId, readAt, mark });
    return 0;
  }
  if (!(await convexMutation<object, { go: boolean }>("backgroundWork:spend", { kind: "prepare", lease })).go) return 0;
  const turn = await countedSideWork(() =>
    callSpectraModel({
      messages: prepareMessages(type, current.title, current.content, found, material),
      reasoning: "low",
      purpose: "daily",
      maxTokens: 6_000,
      responseFormat: { type: "json_object" },
      signal,
      title: "Spectra works ahead",
    }),
  );
  let prepared: ReturnType<typeof readPrepared>;
  try {
    prepared = readPrepared(type, current.content, turn.text, { timeZone });
  } catch {
    // An answer that can't be read is this change without suggestions, not a second call.
    prepared = { why: "", changes: [], ways: [] };
  }
  if (found.wantsWays && prepared.ways.length) await convexMutation("suggestedEdits:leaveWays", { workUnitId: found.workUnitId, ways: prepared.ways });
  if (!prepared.changes.length) {
    await convexMutation("suggestedEdits:lookedOver", { artifactId: found.artifactId, readAt, mark });
    return 0;
  }
  const { offered } = await convexMutation<object, { offered: number }>("suggestedEdits:offer", { artifactId: found.artifactId, source: "prepared", why: prepared.why, changes: prepared.changes, readAt, mark });
  return offered;
}
