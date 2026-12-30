import { useSpectraContextStore } from "@/stores/spectra-context-store";
import { clearRunLedger } from "@/features/spectra/collaboration/run-ledger";
import { clearKeptBodies } from "@/features/spectra/data/kept-bodies";
import { clearThreadCache } from "@/features/spectra/data/thread-cache";
import { clearKeptThreadIndex } from "@/features/spectra/data/api";
import { forgetListedWorks } from "@/features/spectra/threads/work-list";
import { clearLibraryIndex } from "@/features/spectra/library-index/library-index";
import { HANDOFF_STORAGE_KEY } from "@/features/spectra/desktop/handoff";
import { resetPanes } from "@/features/spectra/panes/pane-store";
import { toast } from "@/components/ui/toast";
import { resetTray } from "@/features/spectra/tray/tray-store";
import { ACCOUNT_SCOPE_KEY, prepareAccountStorageScope, retireAccountStorageRequests } from "./account-storage-scope";
export { accountScopeOf, keptAccountScope, accountStorageScope, accountStorageRevision, accountStorageMatches, assertAccountStorageRevision, retireAccountStorageRequests } from "./account-storage-scope";

const ACCOUNT_LOCAL_PREFIXES = [
  "spectra.context.",
  "spectra:shared-workbench:",
  "spectra.library.",
  "spectra.workspace.",
  "spectra:compute:",
  "spectra:preferences:",
  "spectra.bridge.",
  // Kept copies shown while fresh ones load: another account must never see them.
  "spectra:thread-cache:",
  "spectra.threads.",
  // What a page's upper sections said last (data/use-last-answer.ts).
  "spectra.last.",
  "spectra:calendar-overview:",
  "spectra.agent.",
  "spectra.island.",
  // Main and Side tabs name threads and artifacts.
  "spectra.panes.",
  // What was being gathered, by name.
  "spectra.tray.",
];

function removeMatching(storage: Storage, prefixes: readonly string[]) {
  for (const key of Object.keys(storage))
    if (prefixes.some((prefix) => key.startsWith(prefix))) storage.removeItem(key);
}

export function clearAccountScopedStorage() {
  retireAccountStorageRequests();
  if (typeof window === "undefined") return;
  try {
    useSpectraContextStore.setState(useSpectraContextStore.getInitialState(), true);
    removeMatching(window.localStorage, ACCOUNT_LOCAL_PREFIXES);
    for (const key of Object.keys(window.sessionStorage))
      // The app's own request to be signed in belongs to no account: the person signs in here because of it.
      if (key !== HANDOFF_STORAGE_KEY && (key.startsWith("spectra.") || key.startsWith("spectra:")))
        window.sessionStorage.removeItem(key);
  } catch {
    // Storage can be unavailable in hardened/private browser contexts.
  }
  clearRunLedger();
  clearThreadCache();
  clearKeptBodies();
  clearKeptThreadIndex();
  forgetListedWorks();
  clearLibraryIndex();
  resetPanes();
  resetTray();
  toast.forget();
  try {
    if (typeof indexedDB !== "undefined")
      indexedDB.deleteDatabase("spectra-yjs-room-v1");
  } catch {
    // A blocked database is retried by the next account transition.
  }
  try {
    if (typeof caches !== "undefined")
      void caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("spectra-"))
            .map((key) => caches.delete(key)),
        ),
      );
  } catch {
    // Cache storage is optional and must not block sign-out.
  }
}

/** Persisted database IDs can be restored only by their deployment/account. */
export function bindAccountStorageScope(scope: string) {
  if (typeof window === "undefined") return;
  try {
    if (window.localStorage.getItem(ACCOUNT_SCOPE_KEY) === scope) { prepareAccountStorageScope(scope); return; }
    clearAccountScopedStorage();
    window.localStorage.setItem(ACCOUNT_SCOPE_KEY, scope);
  } catch {
    clearAccountScopedStorage();
  }
  prepareAccountStorageScope(scope);
}
