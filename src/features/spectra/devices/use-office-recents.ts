"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { addBridgeOfficeRecent, bridgeOfficeRecents, BRIDGE_OUTDATED, type BridgeOfficeRecent } from "../bridge/client";
import { spectraBus } from "../events";

export type OfficeRecents = {
  files: BridgeOfficeRecent[];
  state: "idle" | "loading" | "ready" | "outdated" | "failed";
  /** Handles being added right now. */
  adding: ReadonlySet<string>;
  add: (file: BridgeOfficeRecent) => Promise<string | null>;
  reload: () => void;
};

const REFRESH_MS = 30_000;

/**
 * The Office files opened lately on this computer, read from its Bridge and
 * kept in this browser only. Read again when the window comes back into view
 * and every half minute while shown, since the list changes as people work.
 */
export function useOfficeRecents(enabled: boolean): OfficeRecents {
  const [files, setFiles] = useState<BridgeOfficeRecent[]>([]);
  const [state, setState] = useState<OfficeRecents["state"]>("idle");
  const [adding, setAdding] = useState<ReadonlySet<string>>(new Set());
  const live = useRef(true);

  const reload = useCallback(() => {
    if (!enabled) return;
    setState((current) => (current === "ready" ? current : "loading"));
    void bridgeOfficeRecents()
      .then((next) => {
        if (!live.current) return;
        setFiles(next);
        setState("ready");
      })
      .catch((error: unknown) => {
        if (!live.current) return;
        setState(error instanceof Error && error.message === BRIDGE_OUTDATED ? "outdated" : "failed");
      });
  }, [enabled]);

  useEffect(() => {
    live.current = true;
    if (!enabled) return;
    reload();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, REFRESH_MS);
    const onFocus = () => reload();
    window.addEventListener("focus", onFocus);
    const off = spectraBus.on("devices.changed", onFocus);
    return () => {
      live.current = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      off();
    };
  }, [enabled, reload]);

  const add = useCallback(async (file: BridgeOfficeRecent) => {
    setAdding((current) => new Set(current).add(file.handle));
    try {
      const grantId = await addBridgeOfficeRecent(file.handle);
      spectraBus.emit("devices.changed", {});
      setFiles((current) => current.map((entry) => (entry.handle === file.handle ? { ...entry, grantId: grantId ?? entry.grantId ?? "pending" } : entry)));
      return grantId;
    } finally {
      setAdding((current) => {
        const next = new Set(current);
        next.delete(file.handle);
        return next;
      });
    }
  }, []);

  return { files, state, adding, add, reload };
}
