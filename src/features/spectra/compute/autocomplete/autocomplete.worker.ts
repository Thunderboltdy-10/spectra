/// <reference lib="webworker" />

import type { AutocompleteContext } from "./autocomplete";

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = (event: MessageEvent<AutocompleteContext & { tier: 1 | 2 }>) => {
  const before = event.data.value.slice(0, event.data.cursor).trimEnd().toLowerCase();
  const terms = [...(event.data.workspaceTerms ?? []), ...(event.data.recentPhrases ?? [])]
    .map((value) => value.trim())
    .filter((value) => value.length > 3 && value.length < 100);
  const token = before.match(/[\p{L}\p{N}'’-]{3,}$/u)?.[0] ?? "";
  const matchingTerm = token
    ? terms.find((term) => term.toLowerCase().startsWith(token) && term.toLowerCase() !== token)
    : undefined;
  // Only the person's own phrases and their workspace's terms; never a stock ending.
  self.postMessage({ suggestion: matchingTerm ? matchingTerm.slice(token.length) : null });
};

export {};
