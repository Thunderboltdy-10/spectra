export type NativeWriteProgress =
  | { state: "queueing" }
  | { state: "pending"; hash: string; baseHash?: string };

type NativeLocalReplica = {
  state: string;
  contentHash?: string;
};

/** In-flight native writes retire when Bridge verifies them, or when disk
 * moved (Word save / failed write) so Syncing cannot hide Keep Spectra. */
export function nativeMaterializationVerified(
  materialization: NativeWriteProgress | undefined,
  local: NativeLocalReplica | undefined,
) {
  return Boolean(
    materialization?.state === "pending" &&
      local?.state === "current" &&
      local.contentHash === materialization.hash,
  );
}

export function nativeMaterializationStale(
  materialization: NativeWriteProgress | undefined,
  local: NativeLocalReplica | undefined,
) {
  if (!materialization || materialization.state !== "pending" || !local) return false;
  if (local.state === "error" || local.state === "diverged" || local.state === "ahead")
    return true;
  // The file as it was before the write is the write not there yet.
  return Boolean(
    local.state !== "pending" && local.contentHash && local.contentHash !== materialization.hash &&
    local.contentHash !== materialization.baseHash,
  );
}
