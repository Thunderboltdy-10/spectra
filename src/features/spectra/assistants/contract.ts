/*
 * What the MCP server sends the embedded view, and what the view asks of it
 * (docs/MCP.md). Everything here can be read by the model, so nothing here is
 * a credential: the view swaps its ticket for a session over HTTPS.
 */

export const VIEW_SESSION_TOOL = "open_view_session";

export type WorkCard = {
  workUnitId: string;
  title: string;
  message: string;
  dueDay?: string;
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
  items: Array<{ artifactId: string; title: string; type: string; role: string; canEdit: boolean }>;
};

export type ViewPayload =
  | { view: "home"; cards: WorkCard[] }
  | { view: "choose"; cards: WorkCard[] }
  | { view: "none"; cards: WorkCard[] }
  | {
      view: "document";
      work: WorkBrief;
      document: { artifactId: string; title: string; canEdit: boolean };
      /** The block to open at, when there is one. */
      anchor?: string;
    };

/** What the ticket buys, sent straight to the view and never to the model. */
export type ViewSession = {
  session: string;
  expiresInMs: number;
  viewer: { accountId: string; displayName: string };
  artifact: Record<string, unknown>;
  canEdit: boolean;
};

export type RoomSession = {
  token: string;
  documentName: string;
  provider: "self_hosted_yjs";
  url: string;
  expiresInMs: number;
  level: "read" | "modify";
  accountId: string;
  displayName: string;
  /** The view's own session, renewed while its grant holds. */
  session: string;
};
