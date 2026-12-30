/*
 * What the MCP server sends the embedded view, and what the view asks of it
 * (docs/MCP.md). Everything here can be read by the model, so nothing here is
 * a credential: the view swaps its ticket for a session over HTTPS.
 */

import type { HarnessInputView } from "../ai/stream-events";

export const VIEW_SESSION_TOOL = "open_view_session";

export type WorkCard = {
  workUnitId: string;
  title: string;
  message: string;
  dueDay?: string;
  dueTime?: string;
  /** Where Continue goes, in words: "Check the short-run labels". */
  next?: string;
  status: "active" | "completed";
  /** False when none of its documents can be opened any more. */
  canOpen: boolean;
};

export type WorkBrief = WorkCard & {
  revision: number;
  goal: string;
  why?: string;
  criteria: string[];
  decisions: Array<{ choice: string; reason?: string }>;
  openQuestions: string[];
  /** Other steps worth taking instead of the next one. */
  options: string[];
  items: Array<{ artifactId: string; title: string; type: string; role: string; canEdit: boolean }>;
};

export type ViewPayload =
  | { view: "home"; cards: WorkCard[] }
  | { view: "choose"; cards: WorkCard[] }
  | { view: "none"; cards: WorkCard[] }
  | {
      view: "document";
      /** The work it belongs to, when it was opened as part of one. */
      work?: WorkBrief;
      document: { artifactId: string; title: string; type: string; canEdit: boolean };
      /** The block to open at, when there is one. */
      anchor?: string;
    }
  /** One place in an artifact, shown in the conversation itself. */
  | { view: "snippet"; document: { artifactId: string; title: string; type: string; canEdit: boolean }; region: string }
  /** One of Spectra's own pages, at Spectra's own address. */
  | { view: "page"; title: string; at: string; /** Artifacts to put side by side. */ beside?: Array<{ id: string; title: string; type: string }>; /** A work to open on its own page. */ workUnitId?: string }
  /** Something Spectra would make or tidy, drawn for the person to accept or decline. */
  | { view: "proposal"; proposalId: string; title: string }
  | { view: "ask"; ask: AskedInput };

/** What only the person can answer: a question, or whether something may happen. Their press answers it, never the assistant. */
export type AskedInput = HarnessInputView & { runId: string };

/** Live data as the person, for two minutes, and the view's own session renewed. Never sent to the model. */
export type LiveToken = { token: string; session: string; expiresInMs: number };

/** What the ticket buys, sent straight to the view and never to the model. */
export type ViewSession = LiveToken & { grantId: string; viewer: { accountId: string; displayName: string; assistantName: string; /** This connection may only read, and so may the view. */ looking?: true } };

export type RoomSession = {
  token: string;
  documentName: string;
  provider: "self_hosted_yjs";
  url: string;
  expiresInMs: number;
  level: "read" | "modify";
  accountId: string;
  displayName: string;
};
