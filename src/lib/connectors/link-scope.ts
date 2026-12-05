import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

/*
 * A connector sync runs with no student session (Convex asked for it), so the
 * file bytes it keeps and the pictures it writes out go through the signed
 * gateway for the link it is syncing, not through a student's token.
 */
const scope = new AsyncLocalStorage<{ bindingId: string }>();

export function withLinkScope<T>(bindingId: string, task: () => Promise<T>) {
  return scope.run({ bindingId }, task);
}

/** The link the current sync works for, if any. */
export function linkScope() {
  return scope.getStore();
}
