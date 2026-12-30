import { isPendingTab } from "./island-model";

type Thread = { runId: string; threadId: string; title: string };

/**
 * Opens a tab's thread where this page has a place for it: its card in Setup,
 * the page's own way, the Side, or else its own page. One not made on the
 * server yet has nothing to open: it opens by itself as soon as it is there.
 */
export function openThreadFrom(thread: Thread, ways: { seen: (runId: string) => void; card?: (runId: string) => void; page?: (runId: string, threadId: string, title: string) => void; side: (thread: { runId: string; threadId: string }) => unknown; full: (threadId: string) => void }) {
  const { runId, threadId, title } = thread;
  if (isPendingTab(threadId)) return;
  ways.seen(runId);
  if (ways.card) ways.card(runId);
  else if (ways.page) ways.page(runId, threadId, title);
  else if (!ways.side({ runId, threadId })) ways.full(threadId);
}
