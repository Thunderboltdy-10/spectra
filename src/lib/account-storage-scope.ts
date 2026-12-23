export const ACCOUNT_SCOPE_KEY = "spectra:account-storage-scope:v1";

let requestRevision = 0;
let preparedScope: string | undefined;

/** Retire pending work immediately, even before the next account query resolves. */
export function retireAccountStorageRequests() { requestRevision += 1; }

export function accountStorageScope() {
  try {
    return window.localStorage.getItem(ACCOUNT_SCOPE_KEY);
  } catch {
    return null;
  }
}

/** Whose kept things these are, in one deployment: the sign-in, and the account it opened. */
export const accountScopeOf = (userId: string | null, accountId: string | null) => JSON.stringify([process.env.NEXT_PUBLIC_CONVEX_URL, userId, accountId]);

/** The account this sign-in opened here last time, or null when what is kept is someone else's or from elsewhere. */
export function keptAccountScope(userId: string) {
  try {
    const kept = accountStorageScope();
    const accountId = kept && (JSON.parse(kept) as unknown[])[2];
    return typeof accountId === "string" && kept === accountScopeOf(userId, accountId) ? kept : null;
  } catch {
    return null;
  }
}

export function prepareAccountStorageScope(scope: string) { preparedScope = scope; }

export function accountStorageRevision() {
  return JSON.stringify([requestRevision, accountStorageScope()]);
}

export function accountStorageMatches(revision: string) {
  const scope = accountStorageScope();
  return revision === JSON.stringify([requestRevision, scope]) && (preparedScope === undefined || preparedScope === scope);
}

export function assertAccountStorageRevision(revision: string) {
  if (!accountStorageMatches(revision)) throw new DOMException("The account changed.", "AbortError");
}
