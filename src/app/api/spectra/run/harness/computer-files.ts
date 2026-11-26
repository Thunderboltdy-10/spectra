import { deviceStoreCall } from "@/lib/device-store";
import { importResource, mediaTypeFromName } from "@/lib/import-resource-server";
import { mutate, query } from "./io";

/*
 * Files on the person's computer that aren't in Spectra yet: looking for them
 * by name, and bringing in the ones the person agrees to. The question is
 * asked on the computer, by Bridge, so nothing said in a conversation can
 * answer it. Bridge decides what can be reached at all.
 */

/** How long the question on the computer may stand before the run goes on without it. */
const ASK_MS = 100_000;
/** How long a synced file takes to appear in the Library, at most. */
const ARRIVE_MS = 25_000;
const ARRIVE_POLL_MS = 1_500;

type Brought = {
  path: string;
  synced?: { grantId: string; relativePath: string };
  name?: string;
  dataBase64?: string;
  error?: string;
  otherFiles?: string[];
};

type SyncedNode = { grantId: string; relativePath: string; nodeId: string; name: string; kind?: string; workId?: string };

const NEEDS_UPDATE = /unknown request|update spectra/i;

function unreachable(message: string) {
  if (NEEDS_UPDATE.test(message)) return "This computer's Spectra for desktop needs updating before Spectra can do this. Offer devices update.";
  if (/DEVICE_STORE_UNAVAILABLE|connect|timed? ?out|socket|closed/i.test(message))
    return "Spectra for desktop isn't reachable on the user's computer right now. Suggest opening it, or devices pair if it was never set up.";
  return null;
}

async function accountId() {
  const settings = await query<Record<string, never>, { accountId: string }>("deviceWorks:settings", {}).catch(() => null);
  return settings?.accountId ?? null;
}

/** Names on the computer, one level down from a path or by words in the name: names and kinds, read-only. */
export async function readComputerNames(input: { path: string; query?: string }) {
  const account = await accountId();
  if (!account) return { available: false, message: "Spectra can't tell whose computer this is right now." };
  try {
    const listing = await deviceStoreCall<Record<string, unknown>>(account, "computerNames", { path: input.path, ...(input.query ? { query: input.query } : {}) });
    // A Bridge from before searching answers with the places instead.
    if (input.query && !("query" in listing))
      return { available: true, ...listing, note: "This computer's Spectra for desktop can't search by name until it is updated. These are its places: list them by path." };
    return { available: true, ...listing };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return { available: false, message: unreachable(message) ?? (message || "That path couldn't be read.") };
  }
}

/**
 * Brings named files and folders in: Office files and folders start to sync,
 * any other file comes in as a copy. `older` asks through an open Spectra page
 * instead, for a Bridge that can't be asked directly.
 */
export async function bringFromComputer(input: { paths: string[]; folderId?: string }, older: (path: string) => void) {
  const account = await accountId();
  if (!account) return { ok: false, message: "Spectra can't tell whose computer this is right now." };
  let answer: { agreed: boolean; items: Brought[] };
  try {
    answer = await deviceStoreCall(account, "bringIn", { paths: input.paths }, ASK_MS);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (NEEDS_UPDATE.test(message)) {
      older(input.paths[0]!);
      return {
        ok: true,
        status: "asked",
        message: `A prompt is open on the user's computer for ${input.paths[0]}. It comes in only if they agree there; find it afterwards with list_library.${input.paths.length > 1 ? " Ask for the others one at a time: their Spectra for desktop is an older one." : ""}`,
      };
    }
    if (/didn't answer/i.test(message))
      return { ok: false, status: "waiting", message: "The question is still open on the user's computer. Tell them to answer it there. Folders and Office files then come in by themselves; ask again for other files." };
    return { ok: false, message: unreachable(message) ?? (message || "That couldn't be brought in.") };
  }
  if (!answer.agreed) return { ok: false, status: "declined", message: "The user chose Not now on their computer, so nothing came in. Don't ask again unless they bring it up." };

  const came: Array<Record<string, unknown>> = [];
  const failed: Array<{ path: string; problem: string }> = [];
  for (const item of answer.items) {
    if (item.error) failed.push({ path: item.path, problem: item.error });
    else if (item.name && item.dataBase64 !== undefined) {
      const bytes = Buffer.from(item.dataBase64, "base64");
      if (!bytes.byteLength) {
        failed.push({ path: item.path, problem: "It is empty." });
        continue;
      }
      try {
        const made = await importResource({
          name: item.name,
          bytes,
          mimeType: mediaTypeFromName(item.name),
          ...(input.folderId ? { parentNodeId: input.folderId } : {}),
        });
        came.push({ path: item.path, as: "a copy", artifactId: made.artifactId });
      } catch {
        failed.push({ path: item.path, problem: "It couldn't be saved in Spectra." });
      }
    }
  }
  const synced = answer.items.filter((item): item is Brought & { synced: NonNullable<Brought["synced"]> } => Boolean(item.synced));
  const nodes = await whenSynced(synced.map((item) => item.synced));
  for (const item of synced) {
    const node = nodes.find((one) => one.grantId === item.synced.grantId && one.relativePath === item.synced.relativePath);
    if (node && input.folderId)
      await mutate("orgTree:createReference", { targetNodeId: node.nodeId, parentId: input.folderId }).catch(() => undefined);
    came.push({
      path: item.path,
      as: "kept in step with the computer",
      ...(node?.workId ? { artifactId: node.workId } : node ? { folderId: node.nodeId } : { arriving: true }),
      ...(item.otherFiles?.length ? { notSynced: item.otherFiles } : {}),
    });
  }
  return {
    ok: came.length > 0,
    came,
    ...(failed.length ? { failed } : {}),
    note: [
      "Read what came in with read_artifact (artifactId) or list_library (folderId); a folder's files keep arriving for a while.",
      came.some((item) => item.arriving) ? "What is marked arriving is on its way: find it with list_library in a moment." : "",
      came.some((item) => item.notSynced) ? "notSynced names files in a folder that only come in as copies: bring_in those that matter, by path." : "",
    ].filter(Boolean).join(" "),
  };
}

async function whenSynced(items: Array<{ grantId: string; relativePath: string }>): Promise<SyncedNode[]> {
  if (!items.length) return [];
  const until = Date.now() + ARRIVE_MS;
  for (;;) {
    const answer = await query<{ items: typeof items }, Array<SyncedNode | null>>("bridge:syncedNodes", { items }).catch((): Array<SyncedNode | null> => []);
    const found = answer.filter((node): node is SyncedNode => Boolean(node));
    if (found.length >= items.length || Date.now() > until) return found;
    await new Promise((resolve) => setTimeout(resolve, ARRIVE_POLL_MS));
  }
}
