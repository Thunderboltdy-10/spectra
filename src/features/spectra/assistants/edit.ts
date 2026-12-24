import "server-only";
import { convexMutation } from "@/lib/convex-server";
import { ConvexHarnessBackend } from "@/app/api/spectra/run/harness/convex-backend";
import { documentRegions, editRegion, placePicture, showsPicture, writtenRegions, type Picture, type Region, type RegionEdit, type RegionEditResult } from "./regions";
import { PASSAGE_CHANGED } from "@/features/spectra/operations/passage-edit";
import { sha256 } from "./tokens";

/*
 * An assistant's edit, through the same path as Spectra's own AI: a run of
 * its own, an operation, the live room, and an answer only once it is saved.
 *
 * What makes a request the same request is what it asks for: the words, the
 * block and the base they were written against. A repeat after a lost answer
 * gets the first answer back. Wanting the same change again later is a new
 * request, because the block's base has moved on.
 */

type Began =
  | { state: "new"; editId: string; runId: string; executionId: string }
  | { state: "saved"; receipt?: string }
  | { state: "running" | "uncertain" };

export type EditReceipt = { change: string; title: string; regions: Region[]; at: number };

export type EditOutcome =
  | { state: "saved"; replayed: boolean; receipt: EditReceipt }
  | { state: "changed"; current: Region }
  | { state: "missing" | "not_text" | "read_only" | "in_progress" | "uncertain" | "busy" }
  | { state: "refused"; reason: string };

type Asked = { grantId: string; clerkId: string; assistantName: string; artifactId: string; signal: AbortSignal };

/** One change to a document: what makes it the same request, how it is written, and when a saved one was put back since. */
type Change = {
  asks: readonly unknown[];
  instruction: string;
  saved: string;
  putBack: (content: unknown) => boolean;
  write: (content: unknown) => RegionEditResult;
};

export function editDocument({ edit, ...asked }: Asked & { edit: RegionEdit }): Promise<EditOutcome> {
  const replaces = edit.how === "replace";
  return changeDocument(asked, {
    asks: [edit.region, edit.base, edit.how, edit.text],
    instruction: `${replaces ? "Rewrite" : "Add after"} a passage from ${asked.assistantName}`,
    saved: replaces ? "Rewrote a passage" : "Added a passage",
    putBack: (content) => replaces && documentRegions(content).find(({ region }) => region === edit.region)?.base === edit.base,
    write: (content) => editRegion(content, edit),
  });
}

export function addPicture({ picture, region, caption, ...asked }: Asked & { picture: Picture; region?: string; caption?: string }): Promise<EditOutcome> {
  return changeDocument(asked, {
    asks: ["picture", picture.assetId, region, caption],
    instruction: `Add a picture from ${asked.assistantName}`,
    saved: "Added a picture",
    putBack: (content) => !showsPicture(content, picture.assetId),
    write: (content) => placePicture(content, picture, { region, caption }),
  });
}

async function changeDocument(input: Asked, change: Change): Promise<EditOutcome> {
  const { artifactId, signal } = input;
  const digest = sha256(JSON.stringify([artifactId, ...change.asks]));
  const begin = (key: string) =>
    convexMutation<object, Began>("assistantGrants:beginEdit", { grantId: input.grantId, artifactId, key, digest, instruction: change.instruction });
  const backendFor = (runId: string, executionId: string) =>
    new ConvexHarnessBackend({
      actorClerkId: input.clerkId,
      runId,
      executionId,
      prompt: `An edit asked for in ${input.assistantName}`,
      timeZone: "UTC",
      assistantName: input.assistantName,
    });

  let began = await begin(digest);
  if (began.state === "saved") {
    // Saved before, yet it isn't there any more: someone put it back, so this is a new request.
    const now = await backendFor("", "").getArtifact(artifactId, signal);
    const receipt = JSON.parse(began.receipt ?? "null") as EditReceipt | null;
    if (now && receipt && change.putBack(now.content)) began = await begin(`${digest}:${receipt.at}`);
  }
  if (began.state === "saved") return { state: "saved", replayed: true, receipt: JSON.parse(began.receipt ?? "{}") as EditReceipt };
  if (began.state !== "new") return { state: began.state === "running" ? "in_progress" : "uncertain" };

  const { editId, runId, executionId } = began;
  const settle = (saved: boolean, receipt: string) =>
    convexMutation<object, { landed: boolean | null }>("assistantGrants:settleEdit", { editId, executionId, saved, receipt });
  const backend = backendFor(runId, executionId);
  const refusedBy = (found: RegionEditResult & { ok: false }): EditOutcome =>
    found.reason === "changed" ? { state: "changed", current: found.current! } : { state: found.reason };
  const stop = async (outcome: EditOutcome, why: string) => {
    await settle(false, why);
    return outcome;
  };
  const saved = async (title: string, before: unknown, next: RegionEditResult & { ok: true }): Promise<EditOutcome> => {
    const after = await backend.getArtifact(artifactId, signal).catch(() => null);
    const receipt: EditReceipt = {
      change: change.saved,
      title,
      regions: writtenRegions(before, next.content, next.regions, after?.content ?? next.content).slice(0, 6).map((region) => ({ ...region, text: region.text.slice(0, 900) })),
      at: Date.now(),
    };
    await settle(true, JSON.stringify(receipt));
    return { state: "saved", replayed: false, receipt };
  };
  let sent: { title: string; before: unknown; next: RegionEditResult & { ok: true } } | null = null;
  try {
    const current = await backend.getArtifact(artifactId, signal);
    if (!current || current.type !== "document") return await stop({ state: "missing" }, "That document can't be opened.");
    if (!current.canEdit) return await stop({ state: "read_only" }, "That document is read-only for this person.");
    const next = change.write(current.content);
    if (!next.ok) return await stop(refusedBy(next), `The passage was ${next.reason}.`);
    sent = { title: current.title, before: current.content, next };
    // Only the passage is sent. It is put into the document as it is when the save goes in.
    const result = await backend.updateArtifact(
      { id: artifactId, type: "document", content: null, passageEdit: next.passage, toolCallId: `assistant:${editId}`, approved: false },
      signal,
    );
    if (result && (!result.ok || result.pause)) {
      const reason = result.pause ? "This change needs the person's approval in Spectra." : result.content;
      return await stop({ state: "refused", reason }, reason);
    }
    return await saved(sent.title, sent.before, sent.next);
  } catch (error) {
    const why = String(error);
    // An error doesn't say whether the change landed; the save's own receipt does.
    const { landed } = await settle(false, "The edit didn't go through.").catch(() => ({ landed: null }));
    if (landed && sent) return await saved(sent.title, sent.before, sent.next);
    if (landed === null) {
      console.error("[assistants] an edit ended without an answer", why.slice(0, 300));
      return { state: "uncertain" };
    }
    if (why.includes(PASSAGE_CHANGED)) {
      const now = await backendFor("", "").getArtifact(artifactId, signal);
      const found = now ? change.write(now.content) : null;
      return found && !found.ok ? refusedBy(found) : { state: "busy" };
    }
    // Others kept writing, and each try met a newer document.
    if (/\bAI_NATIVE_(?:CANONICAL|SOURCE)_STALE\b/.test(why)) return { state: "busy" };
    throw error;
  }
}
