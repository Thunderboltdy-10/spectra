"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import {
  canonicalJsonEqual,
  type ArtifactLiveValue,
} from "../collaboration/artifact-yjs-model";
import type { ReplicaTruth } from "../bridge/status";
import { spectraBus } from "../events";
import {
  nativeMaterializationStale,
  nativeMaterializationVerified,
} from "../bridge/native-materialization-exit";
import {
  nativeMaterializationRequest,
  nativeLiveContentKey,
  nativeLiveNeedsPromotion,
} from "../lenses/native-live-promotion";
import type { RecentNativeOperation } from "../lenses/native-reconciliation";
import type { NativeSaveReceipt } from "../../../../shared/native-office-contract";
import { syncRetryDelayMs } from "../../../../shared/sync-retry-policy";
import { isOneNoteFormat, lensRouteFor, NATIVE_FORMATS } from "../../../../shared/native-formats";

export type NativeMaterialization =
  | { state: "queueing"; artifactId: string }
  | { state: "pending"; artifactId: string; hash: string; baseHash?: string; receipt?: NativeSaveReceipt };

type NativeMaterializationRetry = {
  artifactId: string;
  contentKey: string;
  attempt: number;
  /** What the file can't take as it is: tried again slowly, a few times. */
  slow?: boolean;
};

const SLOW_RETRIES_MS = [20_000, 90_000, 5 * 60_000];
const QUICK_RETRIES = 8;
const RECONCILE_RETRIES = 5;
/** Typed without a pause, the room is never done saving: the file gets what is saved this often. */
const WRITE_WHILE_TYPING_MS = 10_000;
/** Waits before asking a busy choice again; three tries, then the reason shows. */
export const RESOLUTION_BUSY_WAITS = [600, 1500, 3500] as const;

export type NativeConflict = {
  regionIds: string[];
  message: string;
  previews?: Array<{
    regionId: string;
    spectra: string;
    external: string;
    /** Word's whole paragraph, when it can be shown in place. */
    externalBlock?: { text?: string; inlineContent?: Array<Record<string, unknown>> };
    /** Spectra's whole paragraph, so both sides draw as the editor does. */
    spectraBlock?: { text?: string; inlineContent?: Array<Record<string, unknown>> };
  }>;
};

function sameStrings(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** Previews are compared by what they show, not by the object a query handed back. */
function samePreviews(left: NativeConflict["previews"], right: NativeConflict["previews"]) {
  if (!left || !right || left.length !== right.length) return false;
  return left.every((preview, index) => {
    const other = right[index]!;
    return preview.regionId === other.regionId && preview.spectra === other.spectra && preview.external === other.external &&
      Boolean(preview.externalBlock) === Boolean(other.externalBlock) && Boolean(preview.spectraBlock) === Boolean(other.spectraBlock);
  });
}

/** One side for the whole document, or a choice per clashing paragraph. */
export type NativeResolution = "word" | "spectra" | { regions: Record<string, "word" | "spectra" | "both"> };

type NativeLive = {
  liveValue: ArtifactLiveValue;
  synchronize: (next: ArtifactLiveValue) => Promise<unknown>;
  flushSnapshot?: () => ArtifactLiveValue | null;
  modelSnapshot: {
    initialized: boolean;
    validity: string;
    value: { content: unknown } | null;
  };
  unsynchronizedChanges: number;
  transport?: { refreshRoom?(): void; getSyncSnapshot?(): { unsynchronizedChanges: number } } | null;
};

function isRetryableMaterializationError(error: unknown) {
  if (error instanceof TypeError) return true;
  return Boolean(
    error &&
      typeof error === "object" &&
      (error as { retryable?: unknown }).retryable === true,
  );
}

type EditorSnapshot = {
  title: string;
  summary: string;
  tagDraft: string;
  content: unknown;
};

type ReplicaRow = ReplicaTruth & {
  updatedAt?: number;
  contentHash?: string;
  revision: string;
  fidelityMap?: unknown;
  protectedOriginal?: boolean;
};

/** The lens route for a bound format, from the registry. */
export function nativeLensRoute(wordDocument: boolean, nativeFormat?: string) {
  if (wordDocument) return NATIVE_FORMATS.docx.lensRoute;
  return lensRouteFor(nativeFormat) ?? NATIVE_FORMATS.xlsx.lensRoute;
}

/**
 * Lens open, external projection apply, and native reconcile (ARCHITECTURE-PLATFORM §3).
 * The studio still owns the semantic editor; this hook is the only native-file
 * refresh/reconcile path.
 */
export function useArtifactNativeSync({
  artifactId,
  nativeOfficeDocument,
  nativeWordDocument,
  nativeFormat,
  nativeOfficeApplication,
  dirty,
  userHasEditedRef,
  reconcilingRemoteRef,
  currentSnapshotRef,
  live,
  replicas,
  recentOperations,
  bridgeAvailable,
  conflicts,
  setContent,
  setBaseline,
  setDirty,
}: {
  artifactId: string;
  nativeOfficeDocument: boolean;
  nativeWordDocument: boolean;
  /** The bound format extension: picks the lens route from the registry. */
  nativeFormat?: string;
  nativeOfficeApplication: string;
  dirty: boolean;
  userHasEditedRef: MutableRefObject<boolean>;
  reconcilingRemoteRef: MutableRefObject<boolean>;
  currentSnapshotRef: MutableRefObject<EditorSnapshot>;
  live: NativeLive;
  replicas: readonly ReplicaRow[] | undefined;
  recentOperations?: readonly RecentNativeOperation[];
  bridgeAvailable?: boolean;
  conflicts:
    | readonly {
        regionIds: string[];
        partNames: string[];
        previews?: NativeConflict["previews"];
      }[]
    | undefined;
  setContent: (content: unknown) => void;
  setBaseline: (snapshot: EditorSnapshot) => void;
  setDirty: (dirty: boolean) => void;
}) {
  const [nativeWriteError, setNativeWriteError] = useState<string>();
  const [nativeMaterialization, setNativeMaterialization] =
    useState<NativeMaterialization>();
  const [nativeMaterializationRetry, setNativeMaterializationRetry] =
    useState<NativeMaterializationRetry>();
  /** Changes the file can't hold: they stay in Spectra while the rest is written. */
  const [nativeUnwritten, setNativeUnwritten] = useState<{ artifactId: string; count: number }>();
  const [reconcileRetry, setReconcileRetry] = useState(0);
  const reconcileFailuresRef = useRef(0);
  const [nativeAttribution, setNativeAttribution] = useState<string>();
  const [nativeLensProjection, setNativeLensProjection] = useState<unknown>();
  const [nativeProjectionReady, setNativeProjectionReady] = useState(false);
  const [nativeConflict, setNativeConflict] = useState<NativeConflict | null>(
    null,
  );
  const nativeReconciliationRevisionRef = useRef<string | undefined>(undefined);
  const nativeLensRefreshRef = useRef<string | undefined>(undefined);
  const nativeLocalRevisionRef = useRef<string | undefined>(undefined);
  const pendingNativeProjectionRef = useRef<unknown>(undefined);
  const nativeProjectionOverrideRef = useRef<unknown>(undefined);
  /** The shared content the override was laid over; once it moves, the shared copy speaks for itself. */
  const nativeOverrideBaseRef = useRef<unknown>(undefined);
  /** The editor content a waiting projection was read against; newer content outranks it. */
  const stagedFromRef = useRef<unknown>(undefined);
  const stagedProjectionRef = useRef<unknown>(undefined);
  const lastPromotedLiveKeyRef = useRef<string | undefined>(undefined);
  const lastFailedPromotionKeyRef = useRef<string | undefined>(undefined);
  const nativeMaterializationInFlightRef = useRef(new Set<string>());
  /** The work whose file waits for the room to save its last edits, and since when. */
  const [writeWaits, setWriteWaits] = useState<string>();
  const writeWaitsSinceRef = useRef<number | undefined>(undefined);
  /** Works OneNote holds as read-only: edits stay in Spectra, so none is sent again. */
  const nativeReadOnlyRef = useRef(new Set<string>());
  const requestNativeExport = useMutation(api.bridgeSync.requestExport);
  // OneNote does not date every change. Refresh a board while it is visible,
  // and when someone returns to its tab. Convex coalesces requests per device.
  useEffect(() => {
    if (!isOneNoteFormat(nativeFormat) || !bridgeAvailable) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void requestNativeExport({ workId: artifactId as Id<"spectraArtifacts">, refresh: true }).catch(() => undefined);
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    const interval = window.setInterval(refresh, 120_000);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.clearInterval(interval);
    };
  }, [artifactId, nativeFormat, bridgeAvailable, requestNativeExport]);
  const nativeMaterializationRetryAttemptsRef = useRef(new Map<string, number>());
  const localHashRef = useRef<string | undefined>(undefined);
  const activeArtifactIdRef = useRef(artifactId);
  activeArtifactIdRef.current = artifactId;
  const currentNativeMaterialization =
    nativeMaterialization?.artifactId === artifactId
      ? nativeMaterialization
      : undefined;
  const bridgeWasAvailableRef = useRef(bridgeAvailable !== false);

  useEffect(() => {
    lastPromotedLiveKeyRef.current = undefined;
    lastFailedPromotionKeyRef.current = undefined;
    setNativeWriteError(undefined);
    setNativeMaterialization(undefined);
    setNativeMaterializationRetry(undefined);
    setNativeConflict(null);
    nativeMaterializationRetryAttemptsRef.current.clear();
    reconcileFailuresRef.current = 0;
    setWriteWaits(undefined);
    writeWaitsSinceRef.current = undefined;
  }, [artifactId]);

  useEffect(() => {
    if (bridgeAvailable !== false && !bridgeWasAvailableRef.current) {
      lastFailedPromotionKeyRef.current = undefined;
    }
    bridgeWasAvailableRef.current = bridgeAvailable !== false;
  }, [bridgeAvailable]);

  const refreshRoomRef = useRef<(() => void) | undefined>(undefined);
  refreshRoomRef.current = () => live.transport?.refreshRoom?.();
  const unsavedRef = useRef<() => number>(() => 0);
  unsavedRef.current = () => live.transport?.getSyncSnapshot?.().unsynchronizedChanges ?? live.unsynchronizedChanges;
  const applyExternalProjection = useCallback(
    async (
      projection: unknown,
      attribution = `Edited in ${nativeOfficeApplication}`,
    ) => {
      nativeProjectionOverrideRef.current = projection;
      nativeOverrideBaseRef.current = live.liveValue.content;
      const nextValue = { ...live.liveValue, content: projection };
      await live.synchronize(nextValue);
      const snapshot = {
        ...currentSnapshotRef.current,
        content: projection,
      };
      reconcilingRemoteRef.current = true;
      userHasEditedRef.current = false;
      setContent(projection);
      setBaseline(snapshot);
      setDirty(false);
      setNativeAttribution(attribution);
      setNativeLensProjection(undefined);
      setNativeProjectionReady(false);
      window.requestAnimationFrame(() => {
        reconcilingRemoteRef.current = false;
      });
    },
    [
      currentSnapshotRef,
      live,
      nativeOfficeApplication,
      reconcilingRemoteRef,
      setBaseline,
      setContent,
      setDirty,
      userHasEditedRef,
    ],
  );

  useEffect(() => {
    if (!nativeOfficeDocument || nativeLensRefreshRef.current === artifactId)
      return;
    nativeLensRefreshRef.current = artifactId;
    const contentWhenOpening = currentSnapshotRef.current.content;
    let cancelled = false;
    let completed = false;
    const endpoint = nativeLensRoute(nativeWordDocument, nativeFormat);
    void fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "open", artifactId }),
    })
      .then(async (response) => {
        const result = (await response.json().catch(() => null)) as {
          state?: string;
          durableNative?: boolean;
          attribution?: string;
          receipt?: NativeSaveReceipt;
          content?: unknown;
          projection?: unknown;
          message?: string;
          conflict?: NativeConflict;
        } | null;
        if (!response.ok)
          throw new Error(
            result?.message ??
              `The ${nativeOfficeApplication} file could not be opened safely.`,
          );
        if (!cancelled) {
          completed = true;
          if (result?.state === "conflicted") {
            setNativeConflict({
              regionIds: result.conflict?.regionIds ?? [],
              previews: result.conflict?.previews,
              message:
                result.conflict?.message ??
                `${nativeOfficeApplication} and Spectra changed the same artifact region.`,
            });
            return;
          }
          if (result?.durableNative) {
            // The native delta and version already committed to the shared
            // log. Its room catch-up delivers the causal update, preserving
            // any local pending branch; replaying this response as a new full
            // projection would manufacture a second, potentially stale edit.
            nativeProjectionOverrideRef.current = undefined;
            pendingNativeProjectionRef.current = undefined;
            setNativeLensProjection(undefined);
            setNativeProjectionReady(false);
            setNativeAttribution(result.attribution ?? `Edited in ${nativeOfficeApplication}`);
            refreshRoomRef.current?.();
            return;
          }
          const projection = result?.content ?? result?.projection;
          // The first activation can return a full snapshot captured before a
          // newer local/shared edit. Replaying it after autosave manufactures
          // a competing draft, even when dirty and userHasEdited are now clear.
          if (
            projection !== undefined &&
            !canonicalJsonEqual(contentWhenOpening, currentSnapshotRef.current.content)
          )
            return;
          if (projection !== undefined) {
            // Staged, not yet shown: holding it over the shared copy now would
            // hide any edit that lands before it is applied.
            stagedFromRef.current = currentSnapshotRef.current.content;
            stagedProjectionRef.current = projection;
            setNativeLensProjection(projection);
            setNativeProjectionReady(true);
          }
          spectraBus.emit("artifact.lensActivated", { artifactId, projection });
        }
      })
      .catch((error: unknown) => {
        completed = true;
        nativeLensRefreshRef.current = undefined;
        if (!cancelled)
          setNativeWriteError(
            error instanceof Error
              ? error.message
              : `The ${nativeOfficeApplication} file could not be opened safely.`,
          );
      });
    return () => {
      cancelled = true;
      if (!completed && nativeLensRefreshRef.current === artifactId)
        nativeLensRefreshRef.current = undefined;
    };
  }, [
    artifactId,
    currentSnapshotRef,
    nativeOfficeApplication,
    nativeOfficeDocument,
    nativeWordDocument,
    nativeFormat,
  ]);

  const queueNativeMaterialization = useCallback(
    async (snapshot: { content?: unknown }) => {
      if (!nativeOfficeDocument) return;
      if (nativeMaterializationInFlightRef.current.has(artifactId)) {
        setWriteWaits(artifactId);
        return;
      }
      // The room holds a person's edits for a few seconds before it saves them,
      // and the server writes the file from what is saved. Asked sooner, it
      // writes the file without them, so the write waits (the effect below).
      const unsaved = unsavedRef.current() > 0;
      if (unsaved) {
        const now = Date.now();
        writeWaitsSinceRef.current ??= now;
        setWriteWaits(artifactId);
        if (now - writeWaitsSinceRef.current < WRITE_WHILE_TYPING_MS) return;
        writeWaitsSinceRef.current = now;
      }
      nativeMaterializationInFlightRef.current.add(artifactId);
      const contentKey = nativeLiveContentKey(snapshot.content);
      /** The file has this content, or, with some still to be saved, a part of it that no key names. */
      const promoted = () => {
        lastPromotedLiveKeyRef.current = unsaved ? undefined : contentKey;
        lastFailedPromotionKeyRef.current = undefined;
      };
      setNativeMaterialization({ state: "queueing", artifactId });
      setNativeMaterializationRetry(undefined);
      setNativeWriteError(undefined);
      try {
        const endpoint = nativeLensRoute(nativeWordDocument, nativeFormat);
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // The Yjs update is durably acknowledged. The route checkpoints that
          // shared log and materializes its canonical projection server-side.
          body: JSON.stringify(nativeMaterializationRequest(artifactId)),
        });
        const result = (await response.json().catch(() => null)) as {
          hash?: string;
          message?: string;
          state?: string;
          receipt?: NativeSaveReceipt;
          conflict?: NativeConflict;
          unwritten?: unknown[];
        } | null;
        if (!response.ok) {
          const error = new Error(
            result?.message ??
              `This edit could not be written safely to the ${nativeOfficeApplication} file.`,
          );
          Object.assign(error, {
            retryable:
              response.status === 408 ||
              response.status === 425 ||
              response.status === 429 ||
              response.status >= 500,
          });
          throw error;
        }
        if (activeArtifactIdRef.current === artifactId)
          setNativeUnwritten({ artifactId, count: result?.unwritten?.length ?? 0 });
        // cloud_saved / deferred_native: Spectra kept the edit; there is no
        // local Bridge replica (or no retained native payload URL yet). Do not
        // toast NATIVE_PAYLOAD_UNAVAILABLE as a false Word/Office writeback.
        if (result?.state === "read_only") nativeReadOnlyRef.current.add(artifactId);
        if (
          result?.state === "unchanged" ||
          result?.state === "cloud_saved" ||
          result?.state === "read_only" ||
          result?.state === "deferred_native"
        ) {
          nativeMaterializationRetryAttemptsRef.current.delete(contentKey);
          if (activeArtifactIdRef.current !== artifactId) return;
          promoted();
          setNativeMaterialization(undefined);
          return;
        }
        if (result?.state === "conflicted") {
          nativeMaterializationRetryAttemptsRef.current.delete(contentKey);
          if (activeArtifactIdRef.current !== artifactId) return;
          promoted();
          setNativeMaterialization(undefined);
          setNativeConflict({
            regionIds: result.conflict?.regionIds ?? [],
            previews: result.conflict?.previews,
            message:
              result.conflict?.message ??
              `${nativeOfficeApplication} and Spectra changed the same artifact region.`,
          });
          return;
        }
        if (!result?.hash)
          throw new Error(
            `The ${nativeOfficeApplication} write was queued without a verifiable hash.`,
          );
        nativeMaterializationRetryAttemptsRef.current.delete(contentKey);
        if (activeArtifactIdRef.current !== artifactId) return;
        promoted();
        setNativeMaterialization({
          state: "pending",
          artifactId,
          hash: result.hash,
          baseHash: localHashRef.current,
          receipt: result.receipt,
        });
      } catch (error) {
        if (activeArtifactIdRef.current === artifactId) {
          lastFailedPromotionKeyRef.current = contentKey;
          setNativeMaterialization(undefined);
          setNativeWriteError(
            error instanceof Error
              ? error.message
              : `This edit could not be written safely to the ${nativeOfficeApplication} file.`,
          );
          const slow = !isRetryableMaterializationError(error);
          const attempt =
            (nativeMaterializationRetryAttemptsRef.current.get(contentKey) ?? 0) + 1;
          nativeMaterializationRetryAttemptsRef.current.set(contentKey, attempt);
          if (attempt <= (slow ? SLOW_RETRIES_MS.length : QUICK_RETRIES))
            setNativeMaterializationRetry({ artifactId, contentKey, attempt, ...(slow ? { slow } : {}) });
        }
      } finally {
        nativeMaterializationInFlightRef.current.delete(artifactId);
      }
    },
    [
      artifactId,
      nativeOfficeApplication,
      nativeOfficeDocument,
      nativeWordDocument,
      nativeFormat,
    ],
  );

  useEffect(() => {
    // The override only bridges the moment before the shared copy echoes the
    // projection. Any change after that (the echo, normalised or not, or a
    // newer edit) is the shared copy speaking; holding the override longer
    // replays the projection over later work.
    if (
      nativeProjectionOverrideRef.current !== undefined &&
      (canonicalJsonEqual(
        live.liveValue.content,
        nativeProjectionOverrideRef.current,
      ) ||
        !canonicalJsonEqual(live.liveValue.content, nativeOverrideBaseRef.current))
    ) {
      nativeProjectionOverrideRef.current = undefined;
      nativeOverrideBaseRef.current = undefined;
    }
  }, [live.liveValue.content]);

  useEffect(() => {
    const onLensActivated = (detail: {
      artifactId: string;
      projection?: unknown;
    }) => {
      if (detail.artifactId !== artifactId || !detail.projection || dirty)
        return;
      // This hook's own activation already staged it; applying it here too
      // would write the same snapshot twice, the second time over newer work.
      if (detail.projection === stagedProjectionRef.current) return;
      if (
        !live.modelSnapshot.initialized ||
        live.modelSnapshot.validity !== "valid" ||
        live.unsynchronizedChanges > 0
      ) {
        pendingNativeProjectionRef.current = detail.projection;
        stagedFromRef.current = currentSnapshotRef.current.content;
        return;
      }
      void applyExternalProjection(
        detail.projection,
        `Edited in ${nativeOfficeApplication}`,
      ).catch((error: unknown) => {
        setNativeWriteError(
          error instanceof Error
            ? error.message
            : `The ${nativeOfficeApplication} projection could not be applied safely.`,
        );
      });
    };
    return spectraBus.on("artifact.lensActivated", onLensActivated);
  }, [
    applyExternalProjection,
    artifactId,
    currentSnapshotRef,
    dirty,
    live.modelSnapshot.initialized,
    live.modelSnapshot.validity,
    live.unsynchronizedChanges,
    nativeOfficeApplication,
  ]);

  useEffect(() => {
    if (
      !nativeLensProjection ||
      dirty ||
      !live.modelSnapshot.initialized ||
      live.modelSnapshot.validity !== "valid" ||
      live.unsynchronizedChanges > 0
    )
      return;
    const projection = nativeLensProjection;
    setNativeLensProjection(undefined);
    stagedProjectionRef.current = undefined;
    // REM-010 checked the content when the response arrived; it may have
    // waited here through an edit and autosave since. Newer work wins.
    if (!canonicalJsonEqual(stagedFromRef.current, currentSnapshotRef.current.content)) {
      setNativeProjectionReady(false);
      return;
    }
    void applyExternalProjection(
      projection,
      `Opened from ${nativeOfficeApplication}`,
    ).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "";
      if (/maximum update depth|too many re-renders/i.test(message)) return;
      setNativeWriteError(
        message ||
          `The ${nativeOfficeApplication} projection could not be applied safely.`,
      );
    });
  }, [
    applyExternalProjection,
    currentSnapshotRef,
    dirty,
    live.modelSnapshot.initialized,
    live.modelSnapshot.validity,
    live.unsynchronizedChanges,
    nativeLensProjection,
    nativeOfficeApplication,
  ]);

  useEffect(() => {
    const projection = pendingNativeProjectionRef.current;
    if (
      !projection ||
      dirty ||
      !live.modelSnapshot.initialized ||
      live.modelSnapshot.validity !== "valid" ||
      live.unsynchronizedChanges > 0
    )
      return;
    pendingNativeProjectionRef.current = undefined;
    if (!canonicalJsonEqual(stagedFromRef.current, currentSnapshotRef.current.content)) return;
    void applyExternalProjection(
      projection,
      `Edited in ${nativeOfficeApplication}`,
    ).catch((error: unknown) => {
      pendingNativeProjectionRef.current = projection;
      setNativeWriteError(
        error instanceof Error
          ? error.message
          : `The ${nativeOfficeApplication} projection could not be applied safely.`,
      );
    });
  }, [
    applyExternalProjection,
    currentSnapshotRef,
    dirty,
    live.modelSnapshot.initialized,
    live.modelSnapshot.validity,
    live.unsynchronizedChanges,
    nativeOfficeApplication,
  ]);

  const reconcileNativeRevision = useCallback(
    async (resolution?: NativeResolution) => {
      const send = () => fetch(
        nativeLensRoute(nativeWordDocument, nativeFormat),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "reconcile",
            artifactId,
            ...(resolution
              ? {
                  resolution:
                    resolution === "word" && !nativeWordDocument
                      ? "local"
                      : resolution,
                }
              : {}),
          }),
        },
      );
      // The file reported again while the choice was on its way: the same
      // choice is asked again a few times, each after a longer wait, then the
      // reason is shown.
      let response = await send();
      for (const wait of RESOLUTION_BUSY_WAITS) {
        if (response.status !== 409) break;
        const body = (await response.clone().json().catch(() => null)) as { message?: string; error?: string } | null;
        if (!resolution || /RESOLUTION_STALE|New edits arrived/i.test(`${body?.error ?? ""} ${body?.message ?? ""}`)) break;
        await new Promise((resolve) => window.setTimeout(resolve, wait));
        response = await send();
      }
      const result = (await response.json().catch(() => null)) as {
        state?: string;
        settled?: boolean;
        durableNative?: boolean;
        projection?: unknown;
        attribution?: string;
        status?: string;
        message?: string;
        conflict?: {
          regionIds?: string[];
          message?: string;
          previews?: NativeConflict["previews"];
        };
      } | null;
      if (!response.ok)
        throw new Error(
          result?.message ??
            `The ${nativeOfficeApplication} edit could not be reconciled safely.`,
        );
      if (result?.state === "applied" && result.durableNative) {
        nativeProjectionOverrideRef.current = undefined;
        pendingNativeProjectionRef.current = undefined;
        setNativeLensProjection(undefined);
        setNativeProjectionReady(false);
        setNativeAttribution(result.attribution ?? `Edited in ${nativeOfficeApplication}`);
        setNativeConflict(null);
        refreshRoomRef.current?.();
      } else if (result?.state === "applied" && result.projection) {
        await applyExternalProjection(
          result.projection,
          result.attribution ?? `Edited in ${nativeOfficeApplication}`,
        );
        setNativeConflict(null);
      } else if (result?.settled) {
        // Both copies already agree: the question was about one that is gone.
        setNativeConflict(null);
      } else if (result?.state === "current" && result.projection && resolution) {
        await applyExternalProjection(
          result.projection,
          result.attribution ?? `Edited in ${nativeOfficeApplication}`,
        );
        setNativeConflict(null);
      } else if (result?.state === "current" && result.durableNative && result.attribution) {
        setNativeAttribution(result.attribution);
      }
      else if (result?.state === "conflicted")
        setNativeConflict({
          regionIds: result.conflict?.regionIds ?? [],
          previews: result.conflict?.previews,
          message:
            result.conflict?.message ??
            `${nativeOfficeApplication} and Spectra changed the same artifact region.`,
        });
      else if (resolution === "spectra") {
        setNativeConflict(null);
        setNativeAttribution(
          result?.attribution ??
            result?.status ??
            "Waiting to save your Spectra version locally",
        );
      }
      setNativeWriteError(undefined);
      reconcileFailuresRef.current = 0;
    },
    [
      applyExternalProjection,
      artifactId,
      nativeOfficeApplication,
      nativeWordDocument,
      nativeFormat,
    ],
  );

  /** Taking in a save failed: try again in a while, then leave it to the server. */
  const reconcileFailed = useCallback(
    (error: unknown) => {
      setNativeWriteError(
        error instanceof Error
          ? error.message
          : `The ${nativeOfficeApplication} edit could not be reconciled safely.`,
      );
      reconcileFailuresRef.current += 1;
      if (reconcileFailuresRef.current <= RECONCILE_RETRIES) setReconcileRetry(reconcileFailuresRef.current);
    },
    [nativeOfficeApplication],
  );
  useEffect(() => {
    if (!reconcileRetry) return;
    const timer = window.setTimeout(() => {
      setReconcileRetry(0);
      nativeReconciliationRevisionRef.current = undefined;
      void reconcileNativeRevision().catch(reconcileFailed);
    }, syncRetryDelayMs(reconcileRetry + 1, `native-reconcile:${artifactId}`));
    return () => window.clearTimeout(timer);
  }, [artifactId, reconcileRetry, reconcileFailed, reconcileNativeRevision]);

  const nativeLocalReplica = nativeOfficeDocument
    ? replicas
        ?.filter(
          (replica) =>
            replica.kind === "local" && replica.state !== "unavailable",
        )
        .sort(
          (left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0),
        )[0]
    : undefined;
  localHashRef.current = nativeLocalReplica?.contentHash;
  const nativeCloudReplica = nativeOfficeDocument
    ? replicas?.find((replica) => replica.kind === "cloud")
    : undefined;

  useEffect(() => {
    if (!nativeMaterializationRetry) return;
    if (nativeMaterializationRetry.artifactId !== artifactId) return;
    const liveValue = live.modelSnapshot.value;
    const contentKey = nativeLiveContentKey(liveValue?.content);
    if (contentKey !== nativeMaterializationRetry.contentKey) {
      nativeMaterializationRetryAttemptsRef.current.delete(
        nativeMaterializationRetry.contentKey,
      );
      setNativeMaterializationRetry(undefined);
      return;
    }
    if (
      dirty ||
      live.unsynchronizedChanges > 0 ||
      !live.modelSnapshot.initialized ||
      live.modelSnapshot.validity !== "valid" ||
      nativeLocalReplica?.state === "pending"
    )
      return;
    const timer = window.setTimeout(() => {
      setNativeMaterializationRetry(undefined);
      lastFailedPromotionKeyRef.current = undefined;
      if (liveValue) void queueNativeMaterialization(liveValue);
    },
    nativeMaterializationRetry.slow
      ? SLOW_RETRIES_MS[nativeMaterializationRetry.attempt - 1] ?? SLOW_RETRIES_MS.at(-1)!
      : syncRetryDelayMs(
          nativeMaterializationRetry.attempt,
          `native-materialization:${artifactId}:${nativeMaterializationRetry.contentKey}`,
        ));
    return () => window.clearTimeout(timer);
  }, [
    artifactId,
    dirty,
    live.modelSnapshot.initialized,
    live.modelSnapshot.validity,
    live.modelSnapshot.value,
    live.unsynchronizedChanges,
    nativeLocalReplica?.state,
    nativeMaterializationRetry,
    queueNativeMaterialization,
  ]);

  useEffect(() => {
    if (!nativeOfficeDocument || !nativeLocalReplica) return;
    if (currentNativeMaterialization || dirty || live.unsynchronizedChanges > 0)
      return;
    if (
      !live.modelSnapshot.initialized ||
      live.modelSnapshot.validity !== "valid"
    )
      return;
    if (nativeLocalReplica.state === "pending") return;
    if (nativeReadOnlyRef.current.has(artifactId)) return;
    // An Office save not yet taken in comes first; promoting now would write
    // over it.
    if (
      (nativeLocalReplica.state === "ahead" ||
        nativeLocalReplica.state === "diverged") &&
      nativeLocalReplica.protectedOriginal !== true
    )
      return;
    const liveValue = live.modelSnapshot.value;
    if (!liveValue?.content) return;
    const contentKey = nativeLiveContentKey(liveValue.content);
    if (
      !nativeLiveNeedsPromotion({
        initialized: true,
        dirty: false,
        nativeActivity: false,
        unsynchronized: false,
        localReplicaPending: false,
        operations: recentOperations,
        contentKey,
        lastAttemptedKey: lastPromotedLiveKeyRef.current,
        bridgeAvailable,
        lastFailedKey: lastFailedPromotionKeyRef.current,
        protectedOriginal: nativeLocalReplica.protectedOriginal === true,
      })
    )
      return;
    void queueNativeMaterialization(liveValue);
  }, [
    artifactId,
    bridgeAvailable,
    dirty,
    live.modelSnapshot.initialized,
    live.modelSnapshot.validity,
    live.modelSnapshot.value,
    live.unsynchronizedChanges,
    nativeLocalReplica,
    currentNativeMaterialization,
    nativeOfficeDocument,
    queueNativeMaterialization,
    recentOperations,
  ]);

  // The write that waited for the room to save. The promotion above asks for
  // the same when a computer has the file; a work kept only online has no other.
  useEffect(() => {
    if (
      writeWaits !== artifactId ||
      dirty ||
      live.unsynchronizedChanges > 0 ||
      currentNativeMaterialization?.state === "queueing" ||
      nativeMaterializationInFlightRef.current.has(artifactId)
    )
      return;
    setWriteWaits(undefined);
    writeWaitsSinceRef.current = undefined;
    const saved = live.modelSnapshot.value;
    if (
      !saved ||
      nativeLiveContentKey(saved.content) === lastPromotedLiveKeyRef.current
    )
      return;
    void queueNativeMaterialization(saved);
  }, [
    artifactId,
    currentNativeMaterialization?.state,
    dirty,
    live.modelSnapshot.value,
    live.unsynchronizedChanges,
    queueNativeMaterialization,
    writeWaits,
  ]);

  useEffect(() => {
    if (!nativeOfficeDocument || !nativeLocalReplica) return;
    const previousRevision = nativeLocalRevisionRef.current;
    const localChangedSinceCloud = Boolean(
      nativeLocalReplica.contentHash &&
      nativeCloudReplica?.contentHash &&
      nativeLocalReplica.contentHash !== nativeCloudReplica.contentHash,
    );
    nativeLocalRevisionRef.current = nativeLocalReplica.revision;
    if (
      (!previousRevision && !localChangedSinceCloud) ||
      previousRevision === nativeLocalReplica.revision ||
      nativeLocalReplica.state !== "current" ||
      currentNativeMaterialization ||
      dirty ||
      live.unsynchronizedChanges > 0
    )
      return;
    nativeReconciliationRevisionRef.current = `current:${nativeLocalReplica.revision}`;
    const timer = window.setTimeout(() => {
      void reconcileNativeRevision().catch(reconcileFailed);
    }, 360);
    return () => window.clearTimeout(timer);
  }, [
    dirty,
    live.unsynchronizedChanges,
    nativeLocalReplica,
    currentNativeMaterialization,
    nativeOfficeDocument,
    nativeCloudReplica,
    reconcileNativeRevision,
    reconcileFailed,
  ]);

  useEffect(() => {
    if (!currentNativeMaterialization || !nativeLocalReplica) return;
    if (
      nativeMaterializationVerified(currentNativeMaterialization, nativeLocalReplica)
    ) {
      setNativeMaterialization(undefined);
      setNativeAttribution("Saved locally");
    } else if (
      nativeMaterializationStale(currentNativeMaterialization, nativeLocalReplica)
    ) {
      setNativeMaterialization(undefined);
    }
  }, [nativeLocalReplica, currentNativeMaterialization]);

  const reconcilableLocalRevision =
    nativeLocalReplica?.state === "ahead" ||
    nativeLocalReplica?.state === "diverged"
      ? `${nativeLocalReplica.state}:${nativeLocalReplica.revision}`
      : undefined;
  const persistedNativeConflict = nativeOfficeDocument
    ? conflicts?.[0]
    : undefined;

  useEffect(() => {
    if (!nativeOfficeDocument || conflicts === undefined) return;
    if (!persistedNativeConflict) {
      setNativeConflict(null);
      return;
    }
    const regionCount = persistedNativeConflict.regionIds.length;
    const preservedPartCount = persistedNativeConflict.partNames.length;
    setNativeConflict((current) =>
      current
        ? // The same clash read again keeps its object, so nothing redraws for it.
          sameStrings(current.regionIds, persistedNativeConflict.regionIds) &&
          (!persistedNativeConflict.previews || current.previews === persistedNativeConflict.previews ||
            samePreviews(current.previews, persistedNativeConflict.previews))
          ? current
          : {
              ...current,
              regionIds: persistedNativeConflict.regionIds,
              previews: persistedNativeConflict.previews ?? current.previews,
            }
        : {
            regionIds: persistedNativeConflict.regionIds,
            previews: persistedNativeConflict.previews,
            message: regionCount
              ? `${nativeOfficeApplication} and Spectra changed ${regionCount === 1 ? "the same artifact region" : `${regionCount} overlapping artifact regions`}. Choose which version to keep.`
              : preservedPartCount
                ? `${nativeOfficeApplication} and Spectra changed the same preserved native content. Choose which version to keep.`
                : `${nativeOfficeApplication} and Spectra changed this artifact independently. Choose which version to keep.`,
          },
    );
  }, [
    conflicts,
    nativeOfficeApplication,
    nativeOfficeDocument,
    persistedNativeConflict,
  ]);

  useEffect(() => {
    if (
      !nativeOfficeDocument ||
      !reconcilableLocalRevision ||
      (dirty && nativeLocalReplica?.state !== "ahead") ||
      (live.unsynchronizedChanges > 0 &&
        nativeLocalReplica?.state !== "ahead") ||
      nativeReconciliationRevisionRef.current === reconcilableLocalRevision
    )
      return;
    // Marked only once sent: a re-render inside the delay cancels the timer,
    // and the next run must still send it.
    const timer = window.setTimeout(() => {
      nativeReconciliationRevisionRef.current = reconcilableLocalRevision;
      void reconcileNativeRevision().catch(reconcileFailed);
    }, 360);
    return () => window.clearTimeout(timer);
  }, [
    reconcilableLocalRevision,
    dirty,
    live.unsynchronizedChanges,
    nativeLocalReplica?.state,
    reconcileNativeRevision,
    reconcileFailed,
    nativeOfficeDocument,
  ]);

  /** Writes the file again now, whatever came of the last try. */
  const retryNativeWrite = useCallback(() => {
    nativeMaterializationRetryAttemptsRef.current.clear();
    lastFailedPromotionKeyRef.current = undefined;
    reconcileFailuresRef.current = 0;
    setNativeWriteError(undefined);
    const waiting = nativeLocalReplica?.state === "ahead" || nativeLocalReplica?.state === "diverged";
    if (waiting) void reconcileNativeRevision().catch(reconcileFailed);
    else void queueNativeMaterialization(currentSnapshotRef.current);
  }, [currentSnapshotRef, nativeLocalReplica?.state, queueNativeMaterialization, reconcileFailed, reconcileNativeRevision]);

  return {
    nativeWriteError,
    // The slow tries are for a file that can't take this edit yet: the reason
    // is what to show then, not a retry that will most likely say it again.
    nativeWriteRetrying: Boolean((nativeMaterializationRetry && !nativeMaterializationRetry.slow) || reconcileRetry),
    nativeUnwritten: nativeUnwritten?.artifactId === artifactId ? nativeUnwritten.count : 0,
    retryNativeWrite,
    nativeMaterialization: currentNativeMaterialization,
    nativeAttribution,
    setNativeAttribution,
    nativeProjectionReady,
    nativeProjectionOverrideRef,
    nativeConflict,
    setNativeConflict,
    applyExternalProjection,
    queueNativeMaterialization,
    reconcileNativeRevision,
  };
}
