"use node";

import { createHash } from "node:crypto";
import { v } from "convex/values";
import { putBlob, storedBytes } from "./blobStore";
import * as Y from "yjs";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action } from "./functions";
import { base64ToBytes } from "../src/features/spectra/collaboration/device-bytes";
import { deviceBaseline, deviceProjectionOf } from "../src/features/spectra/collaboration/device-work";
import { inlineContentFitsNesting } from "../shared/convex-nesting.mjs";
import { MAX_INLINE_CONTENT_BYTES } from "../shared/durable-content";
import { contentDependencies } from "../shared/durable-dependencies.mjs";
import { decodeSheetsContentFromStorage, encodeArtifactContentForStorage } from "../shared/sheet-cells";

/*
 * The two halves of a move that need the document itself: a work online turned
 * into what a computer keeps, and a computer's copy read back into words. Run
 * here so a Bridge can move works with every page closed.
 */

const workArgs = { credential: v.string(), storeId: v.string(), key: v.string(), artifactId: v.string() };

/** Larger than this doesn't travel in one call; an open Spectra moves it. */
const MAX_TRAVEL_BYTES = 3 * 1024 * 1024;

type Taken = { result: string; head?: string; stateBase64?: string; projection?: string };

export const take = action({
  args: workArgs,
  handler: async (ctx, args): Promise<Taken> => {
    const source = await ctx.runQuery(internal.deviceMoves.takeSource, args);
    if (source.result !== "ok") return { result: source.result };
    let content: unknown = source.content;
    if (source.payload) {
      if (source.payload.byteLength > MAX_TRAVEL_BYTES) return { result: "left" };
      const blob = await storedBytes(ctx, source.payload);
      const bytes = blob ? Buffer.from(await blob.arrayBuffer()) : null;
      if (!bytes || createHash("sha256").update(bytes).digest("hex") !== source.payload.digest) return { result: "left" };
      const body = JSON.parse(bytes.toString("utf8"));
      content = source.payload.path === "content" ? body.content : body;
    }
    // A body kept partly elsewhere is put together by an open Spectra.
    if (JSON.stringify(content ?? null).includes('"spectraContentRef"')) return { result: "left" };
    const baseline = deviceBaseline({
      typeKey: source.blueprintKey,
      title: source.title,
      summary: source.summary,
      tags: source.tags ?? [],
      schemaVersion: source.schemaVersion ?? 1,
      content: source.blueprintKey === "sheets" ? decodeSheetsContentFromStorage(content) : content,
    });
    if (!baseline.projection) return { result: "left" };
    // As text: a Convex value can't nest as deep as a document can.
    const projection = JSON.stringify(baseline.projection);
    if (baseline.stateBase64.length + projection.length > 2 * MAX_TRAVEL_BYTES) return { result: "left" };
    return { result: "ok", head: source.head, stateBase64: baseline.stateBase64, projection };
  },
});

export const bringUp = action({
  args: { ...workArgs, stateBase64: v.string(), schemaVersion: v.number() },
  handler: async (ctx, { stateBase64, schemaVersion, ...args }): Promise<{ result: string }> => {
    const target = await ctx.runQuery(internal.deviceMoves.bringTarget, args);
    if (target.result !== "ok") return { result: target.result };
    const document = new Y.Doc();
    let work: ReturnType<typeof deviceProjectionOf>;
    try {
      Y.applyUpdate(document, base64ToBytes(stateBase64));
      work = deviceProjectionOf(document, schemaVersion);
    } catch {
      // Not readable here; the computer keeps it and says so.
      return { result: "left" };
    } finally {
      document.destroy();
    }
    if (!work || work.blueprintKey !== target.blueprintKey) return { result: "left" };
    const content = encodeArtifactContentForStorage(work.blueprintKey, work.content);
    const bytes = Buffer.from(JSON.stringify(content));
    const inline = bytes.length <= MAX_INLINE_CONTENT_BYTES && inlineContentFitsNesting(content);
    let storageId: Id<"_storage"> | null = null;
    let blob: { token: string; receipt: { key: string } } | null = null;
    let result: { result: string } | null = null;
    try {
      // Large content is kept in R2 when there is a blob Worker, Convex storage otherwise.
      if (!inline) {
        blob = await putBlob("c", args.artifactId, new Uint8Array(bytes), "application/vnd.spectra.content+json");
        if (!blob) storageId = await ctx.storage.store(new Blob([bytes], { type: "application/vnd.spectra.content+json" }));
      }
      result = await ctx.runMutation(internal.deviceMoves.broughtUp, {
        ...args,
        title: work.title.trim() || "Untitled",
        ...(work.summary ? { summary: work.summary } : {}),
        tags: work.tags,
        schemaVersion: work.schemaVersion,
        textIndex: work.text,
        ...(storageId || blob
          ? {
              payload: {
                ...(blob ? { receipt: blob.token } : { storageId: storageId! }),
                digest: createHash("sha256").update(bytes).digest("hex"),
                byteLength: bytes.length,
                dependencies: contentDependencies(content),
              },
            }
          : { content }),
      });
      return result;
    } finally {
      if (storageId && result?.result !== "moved") await ctx.storage.delete(storageId).catch(() => undefined);
      if (blob && result?.result !== "moved") await ctx.scheduler.runAfter(0, internal.blobStore.deleteBlob, { key: blob.receipt.key, attempt: 0 });
    }
  },
});
