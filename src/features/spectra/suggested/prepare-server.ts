import "server-only";
import { readRunPreferences } from "@/app/api/spectra/run/harness/environment";
import { ConvexHarnessBackend } from "@/app/api/spectra/run/harness/convex-backend";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { canSuggestIn } from "../../../../shared/suggested-edits";
import { isAuthoredType, readAuthored } from "../ai/harness/authoring";
import { callSpectraModel } from "../ai/harness/model";
import { countedSideWork } from "../ai/side-usage";
import { prepareMessages, readPrepared, type PrepareWork } from "./prepare";

type ToPrepare = PrepareWork & { workUnitId: string; artifactId: string; sources: Array<{ artifactId: string; role: string }> };

/**
 * Works ahead on one work, as its person, after their morning brief: at most
 * one artifact a day, one model call at low effort, and only when they have
 * changed something since the last time. What it finds waits in the artifact.
 */
export async function prepareWork({ clerkId, timeZone, signal }: { clerkId: string; timeZone: string; signal: AbortSignal }) {
  const preferences = await readRunPreferences(clerkId);
  if (!preferences.prepareWork || preferences.permissions.permissionReadOff.includes("library")) return 0;
  const found = await convexQuery<{ now: number }, ToPrepare | null>("suggestedEdits:toPrepare", { now: Date.now() });
  if (!found) return 0;
  const backend = new ConvexHarnessBackend({ actorClerkId: clerkId, runId: "", executionId: "", prompt: "", timeZone });
  const read = (id: string) => backend.getArtifact(id, signal).catch(() => null);
  const [current, ...sources] = await Promise.all([read(found.artifactId), ...found.sources.map((source) => read(source.artifactId))]);
  if (!current?.canEdit || !canSuggestIn(current.type)) return 0;
  const type = current.type;
  const material = sources.flatMap((source, at) => (source && isAuthoredType(source.type) ? [{ title: source.title, role: found.sources[at]!.role, text: readAuthored(source.type, source.content) }] : []));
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
    // An answer that can't be read is a day without suggestions, not a second call.
    prepared = { why: "", changes: [], ways: [] };
  }
  if (found.wantsWays && prepared.ways.length) await convexMutation("suggestedEdits:leaveWays", { workUnitId: found.workUnitId, ways: prepared.ways });
  if (!prepared.changes.length) {
    await convexMutation("suggestedEdits:lookedOver", { artifactId: found.artifactId });
    return 0;
  }
  const { offered } = await convexMutation<object, { offered: number }>("suggestedEdits:offer", { artifactId: found.artifactId, source: "prepared", why: prepared.why, changes: prepared.changes });
  return offered;
}
