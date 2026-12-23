/*
 * A chat holds one copy of this view per answer. The one open beside the chat
 * speaks for all of them: what is opened from the others opens in it,
 * so its tabs stay. A host that keeps its copies apart just never answers, and
 * each copy looks after itself.
 */
import type { ViewPayload } from "../contract";

type Word =
  | { say: "who" }
  | { say: "beside"; open: boolean }
  | { say: "open"; key: string; payload: ViewPayload }
  | { say: "took"; key: string };

const ANSWER_MS = 250;

const channel = (() => {
  try {
    return typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("spectra-view");
  } catch {
    // A view with no origin of its own has no channel.
    return null;
  }
})();
const post = (word: Word) => channel?.postMessage(word);

let besideHere = false;
let besideElsewhere = false;
let take: ((payload: ViewPayload) => void) | null = null;
const listeners = new Set<() => void>();
const waiting = new Map<string, () => void>();

channel?.addEventListener("message", ({ data }: MessageEvent<Word>) => {
  if (data.say === "who" && besideHere) post({ say: "beside", open: true });
  if (data.say === "beside" && besideElsewhere !== data.open) {
    besideElsewhere = data.open;
    listeners.forEach((listener) => listener());
  }
  if (data.say === "open" && besideHere && take) {
    take(data.payload);
    post({ say: "took", key: data.key });
  }
  if (data.say === "took") waiting.get(data.key)?.();
});
post({ say: "who" });
if (typeof window !== "undefined") window.addEventListener("pagehide", () => sitBeside(false));

/** This copy is the one open beside the chat, or no longer is. */
export function sitBeside(open: boolean, onOpen?: (payload: ViewPayload) => void) {
  take = open ? (onOpen ?? take) : null;
  if (besideHere === open) return;
  besideHere = open;
  post({ say: "beside", open });
}

export const openElsewhere = () => besideElsewhere;
export const onCopies = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Hands something to the copy open beside the chat. False when there is none. */
export function openInOther(payload: ViewPayload): Promise<boolean> {
  if (!channel || besideHere || !besideElsewhere) return Promise.resolve(false);
  const key = crypto.randomUUID();
  return new Promise((resolve) => {
    const end = (took: boolean) => {
      clearTimeout(timer);
      waiting.delete(key);
      if (!took) {
        besideElsewhere = false;
        listeners.forEach((listener) => listener());
      }
      resolve(took);
    };
    const timer = setTimeout(() => end(false), ANSWER_MS);
    waiting.set(key, () => end(true));
    post({ say: "open", key, payload });
  });
}
