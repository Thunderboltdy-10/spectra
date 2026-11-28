import "server-only";

import { randomUUID } from "node:crypto";
import { HocuspocusProvider } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";
import { framedWebSocket } from "../../../shared/collaboration-framing.mjs";
import { artifactProjection } from "../../../scripts/collaboration-artifact-projection.mjs";
import { isDurableContentRef } from "../../../shared/durable-content";
import { collaborationDocumentName } from "@/lib/collaboration-token";
import { deviceRoomEndpoint, deviceStoreCall } from "@/lib/device-store";
import { deviceBaseline, deviceProjectionOf } from "@/features/spectra/collaboration/device-work";
import { planNativeArtifactYjsMutation } from "@/features/spectra/work/models/yjs/native-artifact-model";
import type { LiveValue, SpectraHead, SyncContext } from "./spectra-head";

/*
 * Spectra's side of a sync for a work kept on the person's computer, the
 * default. Its words live in Bridge's store there, so the sync joins that
 * work's room through the hub exactly as the AI does: reads the live
 * document, applies the merge as one edit, keeps a version on the computer
 * either side of it, and tells Convex only what lists show. Nothing of the
 * work is stored in Convex. When the computer is off the link waits for it
 * (DEVICE_WORK_OFFLINE), without using up its tries.
 */

const CONNECT_MS = 10_000;
const FLUSH_MS = 10_000;
const CHECKPOINT_MS = 3_000;

const LABEL: Record<string, string> = {
  notion_page: "Notion",
  google_doc: "Google Docs",
  google_sheet: "Google Sheets",
  google_slides: "Google Slides",
};

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const offline = (detail: string) => new Error(`DEVICE_WORK_OFFLINE: ${detail}`);

type Room = { provider: HocuspocusProvider; document: Y.Doc; failure: () => Error | null };

function joinRoom(url: string, token: string, protocols: string[] | undefined, documentName: string): Room {
  const document = new Y.Doc();
  let failure: Error | null = null;
  const socketClass = protocols
    ? class HubSocket extends WebSocket {
        constructor(address: string | URL) {
          super(address, protocols);
        }
      }
    : WebSocket;
  const provider = new HocuspocusProvider({
    url,
    WebSocketPolyfill: framedWebSocket(socketClass),
    name: documentName,
    document,
    token,
    flushDelay: 20,
    onAuthenticationFailed: ({ reason }: { reason?: string }) => {
      failure = new Error(`CONNECTOR_FORBIDDEN: ${reason || "The computer refused the room."}`);
    },
    onDisconnect: ({ event }: { event: { code: number } }) => {
      if (!provider.synced || provider.hasUnsyncedChanges) failure ??= offline(`The connection to the computer closed (${event.code}).`);
    },
  } as unknown as ConstructorParameters<typeof HocuspocusProvider>[0]);
  return { provider, document, failure: () => failure };
}

async function until(ready: () => boolean, failure: () => Error | null, timeoutMs: number, onTimeout: () => Error) {
  const started = Date.now();
  while (!ready()) {
    const error = failure();
    if (error) throw error;
    if (Date.now() - started > timeoutMs) throw onTimeout();
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** A version on the computer, as the editor and the AI keep them. Nothing when Bridge doesn't confirm in time. */
function checkpoint(room: Room, schemaVersion: number, summary: string) {
  const projection = deviceProjectionOf(room.document, schemaVersion);
  if (projection) room.provider.sendStateless(JSON.stringify({ type: "spectra.device_projection", projection }));
  const confirmationId = randomUUID();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, CHECKPOINT_MS);
    function done() {
      clearTimeout(timer);
      room.provider.off("stateless", heard);
      resolve();
    }
    function heard({ payload }: { payload: string }) {
      try {
        const message = JSON.parse(payload) as { type?: string; confirmationId?: string };
        if (message.type === "spectra.device_checkpoint_saved" && message.confirmationId === confirmationId) done();
      } catch {
        // Not ours.
      }
    }
    room.provider.on("stateless", heard);
    room.provider.sendStateless(JSON.stringify({ type: "spectra.device_checkpoint", source: "import", summary, confirmationId }));
  });
}

export async function readDeviceHead(context: SyncContext): Promise<SpectraHead> {
  const { work, binding } = context;
  const store = work.storageStoreId ?? null;
  const accountId = binding.accountId;
  const label = LABEL[binding.kind] ?? "the other side";

  const summary = await deviceStoreCall<{ storeId?: string }>(accountId, "summary", {}, 4_000, store).catch(() => null);
  if (!summary) throw offline("The computer this work is kept on isn't on.");
  if (store && summary.storeId !== store) throw offline("The computer this work is kept on isn't on.");
  const held = await deviceStoreCall<unknown>(accountId, "get", { artifactId: work._id }, 8_000, store);
  if (!held) {
    // A work whose words reached the computer once is never re-seeded from what Convex has.
    if (work.storageSeeded) throw new Error("DEVICE_WORK_MISSING: This work isn't on the computer it is kept on.");
    if (isDurableContentRef(work.content)) throw new Error("WORK_TOO_LARGE: Open this work once in Spectra, then sync again.");
    const baseline = deviceBaseline({
      typeKey: work.blueprintKey, title: work.title, summary: work.summary, tags: work.tags,
      schemaVersion: work.schemaVersion, content: work.content ?? {},
    });
    await deviceStoreCall(accountId, "seed", { artifactId: work._id, stateBase64: baseline.stateBase64, projection: baseline.projection }, 8_000, store);
  }

  const endpoint = await deviceRoomEndpoint(accountId, store);
  const room = joinRoom(endpoint.url, endpoint.token, endpoint.protocols, collaborationDocumentName(work._id, "root", work.blueprintKey));
  const dispose = () => {
    room.provider.destroy();
    room.document.destroy();
  };
  try {
    await until(() => room.provider.synced && room.provider.isAuthenticated, room.failure, CONNECT_MS,
      () => offline("The computer didn't open this work in time."));
    const json = artifactProjection(room.document, work.schemaVersion) as string | null;
    if (!json) throw new Error("CONNECTOR_HEAD_UNAVAILABLE");
    const before = JSON.parse(json) as LiveValue & { typeKey: string; schemaVersion: number };
    if (isDurableContentRef(before.content)) throw new Error("WORK_TOO_LARGE");
    const value: LiveValue = { title: before.title, summary: before.summary, tags: before.tags ?? [], content: record(before.content) };
    return {
      value,
      dispose,
      change: async (next) => {
        if (artifactProjection(room.document, work.schemaVersion) !== json) throw new Error("CONNECTOR_HEAD_STALE");
        const actor = { kind: "human" as const, accountId, clientId: `cloud:${binding._id}` };
        const plan = planNativeArtifactYjsMutation(room.document, work.blueprintKey as never, { ...before, ...next }, actor);
        if (!plan.regions.length) return undefined;
        await checkpoint(room, work.schemaVersion, `Before the changes from ${label}`);
        if (artifactProjection(room.document, work.schemaVersion) !== json) throw new Error("CONNECTOR_HEAD_STALE");
        room.document.transact(plan.apply, { kind: "cloud-connector", bindingId: binding._id });
        await until(() => !room.provider.hasUnsyncedChanges, room.failure, FLUSH_MS,
          () => offline("The computer didn't take the changes in time."));
        await checkpoint(room, work.schemaVersion, `Changes from ${label}`);
        const after = deviceProjectionOf(room.document, work.schemaVersion);
        // The words are on the computer now; Convex hears only what lists show.
        return {
          kind: "device",
          title: after?.title ?? next.title,
          ...(after?.summary ?? next.summary ? { summary: after?.summary ?? next.summary } : {}),
          tags: after?.tags ?? next.tags,
        };
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
