import { ownChoice } from "../collaboration/signature";

/*
 * This page's connection to the room of a shared folder, work or space
 * (scripts/place-rooms.mjs): who else is there and what they point at. It says
 * only ids. It comes in with a ticket Spectra gives to who may be there, and
 * brings a new one whenever it is asked to; without one it is out, and what the
 * others did there is gone from this page at once.
 */

/** "folder:<id>", "work:<id>" or "space:<id>". */
export type RoomKey = `${"folder" | "work" | "space"}:${string}`;
/** The thing pointed at, by any of the ids its card or row goes by, and where on it (0 to 1 each way). */
export type PlaceFrame = { on: string[]; x: number; y: number; /** Counts the presses. */ n?: number; /** The press that opened what it was on beside this page. */ o?: number; /** What is being dragged. */ d?: string };
export type PlaceMember = {
  id: string;
  account: string;
  name: string;
  color?: string;
  f?: PlaceFrame;
  /** Their AI's tasks at work here, by task. */
  ais: Map<string, PlaceFrame>;
  /** Only their AI is here: the person is somewhere else. */
  away?: true;
};
export type PlaceChange = { kind: "all" } | { kind: "in" | "out"; member: PlaceMember } | { kind: "person" | "ai"; member: PlaceMember; ai?: string; frame: PlaceFrame | null };

type Given = { room: string | null; url?: string; ticket?: string };
type Wired = Omit<PlaceMember, "ais"> & { ais?: { id: string; f: PlaceFrame }[] };
type Heard =
  | { t: "here"; people: Wired[] }
  | { t: "in"; person: Wired }
  | { t: "out"; id: string }
  | { t: "is"; id: string; color?: string; f?: PlaceFrame | null; ai?: string }
  | { t: "again" };

const PROTOCOL = "spectra-places";
/** Often enough to follow a pointer by eye. */
const SAY_EVERY_MS = 50;
const LONGEST_WAIT_MS = 30_000;
/** Closed for a reason that coming back at once would not change (PLACE_CLOSED there). */
const FULL = 4008;
const OPENED_AGAIN = 4009;

/** This tab, in every place it goes to. */
let tab: string | null = null;
const thisTab = () => (tab ??= crypto.randomUUID());

const memberOf = ({ ais, ...person }: Wired): PlaceMember => ({ ...person, ais: new Map((ais ?? []).map(({ id, f }) => [id, f])) });

export class PlaceRoom {
  readonly people = new Map<string, PlaceMember>();
  private socket: WebSocket | null = null;
  private closed = false;
  private tries = 0;
  private again: ReturnType<typeof setTimeout> | undefined;
  private sending: ReturnType<typeof setTimeout> | undefined;
  private saidAt = 0;
  private frame: PlaceFrame | null = null;
  private ais = new Map<string, PlaceFrame>();
  /** What has changed here since it was last said. */
  private unsaid = new Set<string>();

  constructor(
    readonly room: RoomKey,
    private readonly heard: (change: PlaceChange) => void,
    /** Only this person's AI is there, not they. */
    private readonly away = false,
  ) {
    void this.open();
  }

  /** What this person points at now. */
  say(frame: PlaceFrame | null) {
    this.frame = frame;
    this.unsaid.add("");
    this.soon();
  }

  /** What a task of their AI points at now; null once it is done there. */
  sayAi(task: string, frame: PlaceFrame | null) {
    if (frame) this.ais.set(task, frame);
    else if (!this.ais.delete(task)) return;
    this.unsaid.add(task);
    this.soon();
  }

  close() {
    this.closed = true;
    clearTimeout(this.again);
    clearTimeout(this.sending);
    // The last thing said here is where they went.
    if (this.people.size && this.unsaid.size) this.send();
    this.socket?.close();
    this.socket = null;
    this.empty();
  }

  private empty() {
    if (!this.people.size) return;
    this.people.clear();
    this.heard({ kind: "all" });
  }

  /** Null: not for this person. "later": nobody answered. */
  private async ticket(): Promise<Given | null | "later"> {
    try {
      const response = await fetch("/api/spectra/places/ticket", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ room: this.room, tab: thisTab(), away: this.away }) });
      if (!response.ok) return response.status === 401 || response.status === 403 ? null : "later";
      const given = (await response.json()) as Given;
      return given.room && given.url && given.ticket ? given : null;
    } catch {
      return "later";
    }
  }

  private async open() {
    const given = await this.ticket();
    if (this.closed || given === null) return;
    if (given === "later") return this.later();
    const socket = new WebSocket(given.url!, [PROTOCOL, given.ticket!]);
    this.socket = socket;
    socket.onmessage = ({ data }) => this.socket === socket && this.take(String(data));
    socket.onclose = ({ code }) => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.empty();
      if (!this.closed && code !== FULL && code !== OPENED_AGAIN) this.later();
    };
  }

  private later() {
    clearTimeout(this.again);
    this.again = setTimeout(() => void this.open(), Math.min(LONGEST_WAIT_MS, 800 * 2 ** this.tries));
    this.tries += 1;
  }

  private take(data: string) {
    let message: Heard;
    try {
      message = JSON.parse(data) as Heard;
    } catch {
      return;
    }
    if (message.t === "again") return void this.stay();
    if (message.t === "here") {
      this.tries = 0;
      this.people.clear();
      for (const person of message.people) this.people.set(person.id, memberOf(person));
      this.heard({ kind: "all" });
      this.everything();
    } else if (message.t === "in") {
      const member = memberOf(message.person);
      this.people.set(member.id, member);
      this.heard({ kind: "in", member });
      this.everything();
    } else if (message.t === "out") {
      const member = this.people.get(message.id);
      if (!member) return;
      this.people.delete(message.id);
      this.heard({ kind: "out", member });
    } else {
      const member = this.people.get(message.id);
      if (!member) return;
      if (message.color && message.color !== member.color) {
        member.color = message.color;
        this.heard({ kind: "in", member });
      }
      if (message.f === undefined) return;
      const frame = message.f;
      if (message.ai) {
        if (frame) member.ais.set(message.ai, frame);
        else member.ais.delete(message.ai);
        this.heard({ kind: "ai", member, ai: message.ai, frame });
      } else {
        member.f = frame ?? undefined;
        this.heard({ kind: "person", member, frame });
      }
    }
  }

  /** Asked whether they may still be here: a new ticket says so. Without one nothing of the others stays on this page. */
  private async stay() {
    const { socket } = this;
    const given = await this.ticket();
    if (!socket || this.socket !== socket || given === "later") return;
    if (given) return socket.send(JSON.stringify({ ticket: given.ticket }));
    this.close();
  }

  /** Someone who has just come knows nothing of what is here. */
  private everything() {
    if (!this.people.size) return;
    this.unsaid = new Set(["", "color", ...this.ais.keys()]);
    this.soon();
  }

  private soon() {
    // Alone, there is nobody to tell.
    if (this.sending || !this.people.size || !this.unsaid.size) return;
    this.sending = setTimeout(
      () => {
        this.sending = undefined;
        this.send();
      },
      Math.max(0, this.saidAt + SAY_EVERY_MS - Date.now()),
    );
  }

  private send() {
    const { socket } = this;
    if (socket?.readyState !== WebSocket.OPEN) return;
    this.saidAt = Date.now();
    const color = this.unsaid.delete("color") ? ownChoice() : undefined;
    if (this.unsaid.delete("") || color) socket.send(JSON.stringify({ ...(color ? { color } : {}), ...(this.away ? {} : { f: this.frame }) }));
    for (const task of this.unsaid) socket.send(JSON.stringify({ ai: task, f: this.ais.get(task) ?? null }));
    this.unsaid.clear();
  }
}
