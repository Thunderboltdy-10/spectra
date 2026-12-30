"use client";

import { setDocumentDark } from "@/lib/document-theme";
import { markRoot } from "@/lib/root-mark";
import { setTimeOfDayFormat } from "@/components/ui/when";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConvex, useConvexAuth } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import {
  DEFAULT_SPECTRA_PREFERENCES,
  migratePreferences,
  remotePreferenceLayersAreReady,
  resolvePreferences,
  restoreDefaultPreferences,
  updatePreference,
  type PreferenceSection,
  type PreferenceLayerValues,
  type PreferenceScope,
  type SpectraPreferences,
} from "./schema";
import { spectraBus } from "../events";
import { MERGE_OPTIONS } from "./known-commands";
import { subscribeIdleSurfaceRefresh } from "../data/idle-surface";
import { PREFERENCE_SAVE_FAILURE } from "./preference-save-status";

export {
  PREFERENCE_SAVE_FAILURE,
  PREFERENCE_SAVING,
  preferenceSaveStatus,
} from "./preference-save-status";

export const SPECTRA_PREFERENCES_STORAGE_KEY = "spectra:preferences:v2";
const LEGACY_KEYS = ["spectra:preferences:v1", "spectra-preferences"];
const MIGRATION_KEY = "spectra:preferences:account-migrated:v2";
const DEVICE_ID_KEY = "spectra:preferences:device-id";
const DEVICE_SECTIONS = new Set<PreferenceSection>([
  "appearance",
  "accessibility",
  "compute",
]);

// Hook instances share writes so one consumer cannot publish an older reply
// while another is still saving the next Setup step (or another setting).
const preferenceWrites = new WeakMap<object, { generation: number; pending: number; refreshers: Set<() => void> }>();

function deviceId(storage: Pick<Storage, "getItem" | "setItem">) {
  const existing = storage.getItem(DEVICE_ID_KEY);
  if (existing) return existing;
  const next = globalThis.crypto?.randomUUID?.() ?? `device-${Date.now()}`;
  storage.setItem(DEVICE_ID_KEY, next);
  return next;
}

function layerFromPreferences(
  preferences: SpectraPreferences,
  sections: "account" | "device",
): PreferenceLayerValues {
  const values: PreferenceLayerValues = {};
  for (const section of Object.keys(preferences).filter(
    (key) => key !== "version",
  ) as PreferenceSection[]) {
    const isDevice = DEVICE_SECTIONS.has(section);
    if ((sections === "device") === isDevice) {
      (values as Record<string, unknown>)[section] = preferences[section];
    }
  }
  return values;
}

/*
 * Some thirty parts of a page each read this computer's preferences when they
 * mount. The same stored text gives the same answer, so it is worked out once
 * and shared until the text changes.
 */
const deviceReads = new WeakMap<object, { raw: string | null; value: SpectraPreferences }>();

export function readDevicePreferences(
  storage: Pick<Storage, "getItem">,
): SpectraPreferences {
  const raw = storage.getItem(SPECTRA_PREFERENCES_STORAGE_KEY);
  const kept = deviceReads.get(storage);
  if (kept && raw !== null && kept.raw === raw) return kept.value;
  const value = readDevicePreferencesFresh(storage);
  if (raw !== null) deviceReads.set(storage, { raw, value });
  return value;
}

function readDevicePreferencesFresh(
  storage: Pick<Storage, "getItem">,
): SpectraPreferences {
  const resolveDevice = (value: unknown) => {
    const migrated = migratePreferences(value);
    const { version: _version, ...values } = migrated;
    return resolvePreferences([{ scope: "device", values }], MERGE_OPTIONS);
  };
  const current = storage.getItem(SPECTRA_PREFERENCES_STORAGE_KEY);
  if (current) {
    try {
      return resolveDevice(JSON.parse(current));
    } catch {
      return DEFAULT_SPECTRA_PREFERENCES;
    }
  }
  for (const key of LEGACY_KEYS) {
    const value = storage.getItem(key);
    if (!value) continue;
    try {
      return resolveDevice(JSON.parse(value));
    } catch {
      continue;
    }
  }
  return DEFAULT_SPECTRA_PREFERENCES;
}

/*
 * Every hook works its own answer out of the account's settings. Two answers
 * that say the same are one: passing on each as news made every part of the
 * app draw again once for every other part, for one press.
 */
const preferenceTexts = new WeakMap<SpectraPreferences, string>();
function textOf(preferences: SpectraPreferences) {
  let text = preferenceTexts.get(preferences);
  if (text === undefined) preferenceTexts.set(preferences, (text = JSON.stringify(preferences)));
  return text;
}
export const samePreferences = (left: SpectraPreferences, right: SpectraPreferences) => left === right || textOf(left) === textOf(right);

const resolveLayers = (layers: ReadonlyArray<{ scope: PreferenceScope; values: unknown }>) =>
  resolvePreferences(layers.map((layer) => ({ scope: layer.scope, values: layer.values as PreferenceLayerValues })), MERGE_OPTIONS);

export function writeDevicePreferences(
  storage: Pick<Storage, "setItem">,
  preferences: SpectraPreferences,
) {
  storage.setItem(SPECTRA_PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
}

/** The motion level mirrored onto `html[data-spectra-motion]`. A "reduce
    motion" switch lowers "full" to "reduced"; it never raises "none". */
export function documentMotionLevel(
  preferences: SpectraPreferences,
): SpectraPreferences["appearance"]["motionLevel"] {
  const level = preferences.appearance.motionLevel;
  if (level === "none") return "none";
  return preferences.appearance.reducedMotion ||
    preferences.accessibility.reducedMotion
    ? "reduced"
    : level;
}

let held = 0;
/**
 * Spectra has changed a setting and has yet to be seen pressing it: until then
 * nothing here takes on what the account says now. Let go of, everything does.
 */
export function holdPreferences(): () => void {
  held += 1;
  let over = false;
  return () => {
    if (over) return;
    over = true;
    held -= 1;
    if (!held) spectraBus.emit("settings.changedElsewhere", {});
  };
}

// The preferences the page last took on; the same ones again change nothing.
let appliedPreferences: SpectraPreferences | null = null;
let appliedTheme: SpectraPreferences["appearance"]["theme"] | null = null;

function applyDocumentPreferences(preferences: SpectraPreferences) {
  if (appliedPreferences === preferences) return;
  appliedPreferences = preferences;
  // A light or dark chosen for this computer holds after a reload;
  // "Match computer" follows the computer once it is chosen, and otherwise leaves the page as this browser last had it.
  const theme = preferences.appearance.theme;
  if (theme !== "system") setDocumentDark(theme === "dark");
  else if (appliedTheme && appliedTheme !== "system") setDocumentDark(window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false);
  appliedTheme = theme;
  setTimeOfDayFormat(preferences.general.timeFormat);
  markRoot({
    spectraDensity: preferences.appearance.density,
    spectraContrast: preferences.appearance.contrast === "high" || preferences.accessibility.highContrast ? "high" : "standard",
    spectraMotion: documentMotionLevel(preferences),
    spectraStreamingReveal: String(Boolean(preferences.appearance.streamingReveal)),
    spectraTailShimmer: String(Boolean(preferences.appearance.activeTailShimmer)),
    spectraEditorText: preferences.appearance.editorTextScale,
    spectraInterfaceText: preferences.appearance.interfaceTextScale,
    spectraFocus: preferences.accessibility.alwaysVisibleFocus ? "always" : "automatic",
  });
}

export function useSpectraPreferences({
  workspaceId,
  workType,
}: { workspaceId?: string; workType?: string } = {}) {
  const [preferences, setPreferences] = useState(DEFAULT_SPECTRA_PREFERENCES);
  const [hydrated, setHydrated] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [currentDeviceId, setCurrentDeviceId] = useState<string | null>(null);
  const convex = useConvex() as ReturnType<typeof useConvex> | undefined;
  const writes = useMemo(() => {
    const key = convex ?? {};
    let shared = preferenceWrites.get(key);
    if (!shared) {
      shared = { generation: 0, pending: 0, refreshers: new Set() };
      preferenceWrites.set(key, shared);
    }
    return shared;
  }, [convex]);
  /*
   * Account-scoped queries require a session. Public surfaces (the landing
   * page among them) mount this hook signed out; subscribing anyway made the
   * server answer AUTH_NOT_SIGNED_IN on a loop. A signed-out device keeps its
   * local preferences and nothing else. In this app a mounted Convex client
   * implies the auth provider is mounted too, so this call cannot throw.
   */
  const { isAuthenticated, isLoading: authLoading } = useConvexAuth();
  const signedIn = isAuthenticated === true;
  const [remoteLayers, setRemoteLayers] = useState<
    Array<{
      scope: PreferenceScope;
      values: unknown;
      updatedAt: number;
    }>
  >();
  const writeLayer = useCallback(
    (args: {
      scope: PreferenceScope;
      scopeKey: string;
      values: PreferenceLayerValues;
    }) => {
      if (!convex || !signedIn) return Promise.resolve(null);
      return convex.mutation(api.accountPreferences.writeLayer, args);
    },
    [convex, signedIn],
  );
  const migrated = useRef(false);
  const initialCache = useRef<SpectraPreferences | null>(null);
  const preferencesRef = useRef(preferences);
  const confirmedRef = useRef(DEFAULT_SPECTRA_PREFERENCES);
  const externalRefreshGeneration = useRef(0);
  const remoteGeneration = useRef(0);
  const remoteSeen = useRef(false);
  /** The account's settings are the ones given out, not only here: until then the defaults would pass for its own. */
  const [caughtUp, setCaughtUp] = useState(false);
  const inflightWrites = useRef(0);
  /** The account's last answer, also when it was not drawn because the screen said the same. */
  const newestLayers = useRef<typeof remoteLayers>(undefined);
  /** Goes up when what was held is let go of. */
  const [released, setReleased] = useState(0);
  preferencesRef.current = preferences;

  const beginWrite = useCallback(() => {
    inflightWrites.current += 1;
    writes.pending += 1;
    setSaving(true);
  }, [writes]);

  const endWrite = useCallback(() => {
    inflightWrites.current = Math.max(0, inflightWrites.current - 1);
    setSaving(inflightWrites.current > 0);
    writes.pending -= 1;
    if (writes.pending === 0) writes.refreshers.forEach(refresh => refresh());
  }, [writes]);

  const commitLocal = useCallback((next: SpectraPreferences) => {
    if (samePreferences(preferencesRef.current, next) && samePreferences(readDevicePreferences(window.localStorage), next)) {
      applyDocumentPreferences(next);
      return;
    }
    preferencesRef.current = next;
    setPreferences(next);
    writeDevicePreferences(window.localStorage, next);
    applyDocumentPreferences(next);
    spectraBus.emit("settings.changed", { preferences: next });
  }, []);

  useEffect(
    () =>
      spectraBus.on("settings.changed", ({ preferences: next }) => {
        if (samePreferences(preferencesRef.current, next)) return;
        preferencesRef.current = next;
        setPreferences(next);
        applyDocumentPreferences(next);
      }),
    [],
  );

  useEffect(() => {
    const next = readDevicePreferences(window.localStorage);
    initialCache.current = next;
    confirmedRef.current = next;
    preferencesRef.current = next;
    setCurrentDeviceId(deviceId(window.localStorage));
    setPreferences(next);
    applyDocumentPreferences(next);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!convex || !currentDeviceId || !signedIn) return;
    let cancelled = false;
    let unsub: (() => void) | null = null;
    const subscribe = () => {
      if (cancelled) return;
      unsub?.();
      const watch = convex.watchQuery(api.accountPreferences.layers, {
        deviceId: currentDeviceId,
        workspaceId,
        workType,
      });
      const publish = () => {
        if (cancelled || writes.pending > 0) return;
        try {
          const value = watch.localQueryResult();
          if (value === undefined) return;
          remoteGeneration.current = writes.generation;
          newestLayers.current = value ?? undefined;
          const resolved = value === null ? null : resolveLayers(value);
          // What the account holds is what is on screen already: nothing to draw again.
          if (resolved && remoteSeen.current && samePreferences(resolved, preferencesRef.current)) confirmedRef.current = preferencesRef.current;
          else setRemoteLayers(value ?? undefined);
          // An answer from before the account had a layer is no answer yet: the next one is news even where it says the same.
          remoteSeen.current = remotePreferenceLayersAreReady(value ?? undefined);
          // Setup must observe the acknowledged write, not a parked query's
          // cached answer. Keep it live until Setup is durably finished.
          if (resolved?.integrations.setupStatus !== "done") return;
          unsub?.();
          unsub = null;
        } catch (error) {
          console.warn("[spectra:preferences] subscription unavailable", error);
        }
      };
      unsub = watch.onUpdate(publish);
      publish();
    };
    writes.refreshers.add(subscribe);
    subscribe();
    const stopIdle = subscribeIdleSurfaceRefresh(subscribe);
    const stopElsewhere = spectraBus.on("settings.changedElsewhere", () => {
      setRemoteLayers((current) => newestLayers.current ?? current);
      setReleased((count) => count + 1);
      subscribe();
    });
    return () => {
      cancelled = true;
      writes.refreshers.delete(subscribe);
      unsub?.();
      stopIdle();
      stopElsewhere();
    };
  }, [convex, currentDeviceId, workspaceId, workType, signedIn, writes]);

  const resolvedRemote = useMemo(() => {
    if (!remotePreferenceLayersAreReady(remoteLayers)) return null;
    return resolveLayers(remoteLayers);
  }, [remoteLayers]);

  useEffect(() => {
    if (!resolvedRemote || !hydrated) return;
    setCaughtUp(true);
    if (held) return;
    if (writes.pending > 0 || remoteGeneration.current !== writes.generation) return;
    confirmedRef.current = resolvedRemote;
    commitLocal(resolvedRemote);
    setSaveError(null);
  }, [commitLocal, hydrated, released, resolvedRemote, writes]);

  useEffect(() => {
    if (
      !convex ||
      !hydrated ||
      !signedIn ||
      !currentDeviceId ||
      !remoteLayers ||
      migrated.current
    )
      return;
    migrated.current = true;
    if (window.localStorage.getItem(MIGRATION_KEY)) return;
    const cached =
      initialCache.current ?? readDevicePreferences(window.localStorage);
    const writes = [
      writeLayer({
        scope: "device" as const,
        scopeKey: currentDeviceId,
        values: layerFromPreferences(cached, "device"),
      }),
    ];
    if (!remoteLayers.some((layer) => layer.scope === "account")) {
      writes.push(
        writeLayer({
          scope: "account",
          scopeKey: "account",
          values: layerFromPreferences(cached, "account"),
        }),
      );
    }
    void Promise.all(writes).then(
      () => window.localStorage.setItem(MIGRATION_KEY, "true"),
      () => setSaveError(PREFERENCE_SAVE_FAILURE),
    );
  }, [convex, currentDeviceId, hydrated, remoteLayers, signedIn, writeLayer]);

  const revertFailedWrite = useCallback((generation: number) => {
    if (generation !== writes.generation) return;
    commitLocal(confirmedRef.current);
    setSaveError(PREFERENCE_SAVE_FAILURE);
  }, [commitLocal, writes]);

  const persistSection = useCallback(
    async <K extends PreferenceSection>(section: K, next: SpectraPreferences, generation: number, patch: Partial<SpectraPreferences[K]>) => {
      if (!currentDeviceId || !signedIn) return;
      const scope = DEVICE_SECTIONS.has(section) ? "device" : "account";
      const scopeKey = scope === "device" ? currentDeviceId : "account";
      beginWrite();
      try {
        await writeLayer({
          scope,
          scopeKey,
          // Unrelated settings must not replay an old Setup step (including
          // writes from another tab). Workbar keeps its normalization rules.
          values: { [section]: (section === "workbar" ? next[section] : patch) as PreferenceLayerValues[K] },
        });
        if (generation === writes.generation) {
          confirmedRef.current = next;
          setSaveError(null);
        } else {
          // A later write is still out: this one is kept all the same, so a
          // failure of that later one never takes this one back with it.
          confirmedRef.current = updatePreference(confirmedRef.current, section, patch, MERGE_OPTIONS);
        }
      } catch {
        revertFailedWrite(generation);
      } finally {
        endWrite();
      }
    },
    [beginWrite, currentDeviceId, endWrite, revertFailedWrite, signedIn, writeLayer, writes],
  );

  const replace = useCallback(
    (next: SpectraPreferences) => {
      const pruned = updatePreference(next, "workbar", next.workbar, MERGE_OPTIONS);
      const generation = ++writes.generation;
      commitLocal(pruned);
      if (!currentDeviceId || !signedIn) {
        confirmedRef.current = pruned;
        return;
      }
      beginWrite();
      void Promise.all([
        writeLayer({
          scope: "account",
          scopeKey: "account",
          values: layerFromPreferences(pruned, "account"),
        }),
        writeLayer({
          scope: "device",
          scopeKey: currentDeviceId,
          values: layerFromPreferences(pruned, "device"),
        }),
      ]).then(
        () => {
          if (generation === writes.generation) {
            confirmedRef.current = pruned;
            setSaveError(null);
          }
        },
        () => revertFailedWrite(generation),
      ).finally(() => {
        endWrite();
      });
    },
    [beginWrite, commitLocal, currentDeviceId, endWrite, revertFailedWrite, signedIn, writeLayer, writes],
  );

  const update = useCallback(
    <K extends PreferenceSection>(
      section: K,
      patch: Partial<SpectraPreferences[K]>,
    ) => {
      const next = updatePreference(preferencesRef.current, section, patch, MERGE_OPTIONS);
      const generation = ++writes.generation;
      commitLocal(next);
      void persistSection(section, next, generation, patch);
    },
    [commitLocal, persistSection, writes],
  );

  const reset = useCallback(
    () => replace(restoreDefaultPreferences(preferencesRef.current)),
    [replace],
  );

  /** Refresh after an external, receipted settings operation. The caller cannot
   * inject an accepted value or issue another write through this seam. */
  const refreshConfirmedPreferences = useCallback(async () => {
    if (!convex || !signedIn || !currentDeviceId)
      throw new Error("SETTINGS_SESSION_UNAVAILABLE");
    const generation = writes.generation;
    const refreshGeneration = ++externalRefreshGeneration.current;
    const layers = await convex.query(api.accountPreferences.layers, {
      deviceId: currentDeviceId, workspaceId, workType,
    });
    // A human write that started during this read owns the local optimistic
    // value. Its existing completion refresh will reconcile server state.
    if (generation !== writes.generation ||
      refreshGeneration !== externalRefreshGeneration.current || writes.pending > 0) return;
    remoteGeneration.current = generation;
    setRemoteLayers(layers ?? undefined);
  }, [convex, signedIn, currentDeviceId, workspaceId, workType, writes]);

  /* What the account says has arrived (or there is no account to ask): a
     default read before then is not the person's choice, so anything that
     opens by itself on an account value waits for this. */
  const accountReady = hydrated && !authLoading && (!signedIn || (resolvedRemote !== null && caughtUp));
  return { preferences, hydrated, accountReady, saveError, saving, update, replace, reset, refreshConfirmedPreferences };
}
