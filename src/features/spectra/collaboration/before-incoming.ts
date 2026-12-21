import type * as Y from "yjs";

/*
 * What has to happen on this page just before someone else's change is taken
 * into a document. An editor uses it to read a click the browser knows about
 * and the editor doesn't yet: the change redraws the text and puts the cursor
 * back where the editor last knew it, so the click would be lost.
 */
const waiting = new WeakMap<Y.Doc, Set<() => void>>();

export function beforeIncoming(document: Y.Doc, run: () => void) {
  const runs = waiting.get(document) ?? new Set();
  waiting.set(document, runs.add(run));
  return () => void runs.delete(run);
}

export function readyForIncoming(document: Y.Doc) {
  for (const run of waiting.get(document) ?? []) run();
}
