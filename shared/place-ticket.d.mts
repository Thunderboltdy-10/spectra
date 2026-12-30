export type PlaceTicketClaims = {
  /** "folder:<id>", "work:<id>" or "space:<id>". */
  room: string;
  /** The places being here hangs on: once who may be in one of them changes, this is asked again. */
  under: string[];
  /** The account. */
  sub: string;
  /** This page's own id in the room. */
  id: string;
  name: string;
  /** Only their AI is there, at work on something in it; they are somewhere else. */
  away?: true;
};
export declare const PLACE_TICKET_MS: number;
export declare function placeMemberId(accountId: string, tab: string): string;
export declare function signPlaceTicket(claims: PlaceTicketClaims, key: string, now?: number): string;
export declare function readPlaceTicket(ticket: string, key: string, now?: number): (PlaceTicketClaims & { iat: number; exp: number }) | null;
