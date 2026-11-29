/// <reference lib="webworker" />
import { answerFromIndex, type IndexRequest, type IndexRow } from "./index-query";

/*
 * Sorting, filtering and name search over a large Library index, off the page
 * so typing never waits (06, "Loading fast"). The worker keeps its own copy of
 * the rows; the page sends it every change.
 */

export type WorkerMessage =
  | { type: "load"; rows: IndexRow[] }
  | { type: "upsert"; rows: IndexRow[] }
  | { type: "remove"; ids: string[] }
  | { type: "ask"; id: number; request: IndexRequest; limit: number };

export type WorkerAnswer = { id: number; answer: IndexRow[] };

const rows = new Map<string, IndexRow>();

self.onmessage = (event: MessageEvent<WorkerMessage>) => {
  const message = event.data;
  if (message.type === "load") {
    rows.clear();
    for (const row of message.rows) rows.set(row.nodeId, row);
  } else if (message.type === "upsert") {
    for (const row of message.rows) rows.set(row.nodeId, row);
  } else if (message.type === "remove") {
    for (const id of message.ids) rows.delete(id);
  } else {
    const reply: WorkerAnswer = { id: message.id, answer: answerFromIndex(rows, message.request, message.limit) };
    self.postMessage(reply);
  }
};
