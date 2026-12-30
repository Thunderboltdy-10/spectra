import { computerLineUrl, freshRelayTicket, keepTicketFresh, RELAY_PROTOCOL } from "../../../bridge/device-relay";
import { CodeAway } from "../protocol";
import type { CodeEvent } from "../protocol";
import { proveDevice } from "./device-key";

/*
 * The line from this page to Spectra for desktop on another computer of the
 * same person, through the hub. One line carries every question and what
 * happens there. It says at once when that computer can't be reached and why,
 * tries a line that broke a few times, looks a few times more without a word
 * whether the computer woke, and then waits for a reason to try again: the
 * page comes back in front, the network does, the computer shows itself, or
 * the person asks.
 */

/** `joining`: being tried now. `off`: not connected to Spectra. `asleep`: connected and silent. `old`: its Spectra can't do this yet. `lost`: this page couldn't get there. */
export type LinePhase = "joining" | "ready" | "off" | "asleep" | "old" | "lost";

const CLOSED: Record<number, LinePhase> = { 4404: "off", 4408: "asleep", 4426: "old" };
const HELLO_MS = 14_000;
const RETRY_MS = [700, 2_000, 5_000];
/** A computer that was off or asleep is looked for this long after, each time, while its page is in front. Then no more. */
const QUIET_MS = [8_000, 15_000, 30_000, 60_000, 120_000, 240_000];
/** Up for this long, a line that breaks starts counting anew. */
const STEADY_MS = 30_000;
/** Kept this long after the last page left it, for going back and forth. */
const LINGER_MS = 20_000;

type Waiting = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

export type LineWorld = {
  dial: (computer: string) => Promise<WebSocket | null>;
  prove: typeof proveDevice;
  keepFresh: (socket: WebSocket) => () => void;
};

const world: LineWorld = {
  dial: async (computer) => {
    const ticket = await freshRelayTicket();
    return ticket ? new WebSocket(computerLineUrl(ticket, "code", computer), [RELAY_PROTOCOL, ticket.ticket]) : null;
  },
  prove: proveDevice,
  keepFresh: keepTicketFresh,
};

export class AfarLine {
  phase: LinePhase = "joining";
  /** Let in on that computer: without it, this device only looks there. Null until the computer said. */
  trusted: boolean | null = null;
  onTrusted: ((trusted: boolean) => void) | null = null;
  onEvents: ((events: CodeEvent[]) => void) | null = null;
  onNumber: ((number: string) => void) | null = null;
  onPhase: ((phase: LinePhase) => void) | null = null;
  private socket: WebSocket | null = null;
  private open = false;
  private users = 0;
  private tries = 0;
  /** How many times it has looked by itself, and whether it is looking now: the page keeps saying what it said. */
  private looks = 0;
  private quiet = false;
  private turn = 0;
  private nextId = 1;
  private waiting = new Map<number, Waiting>();
  private ready: Array<() => void> = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private linger: ReturnType<typeof setTimeout> | undefined;

  constructor(readonly computer: string, private readonly world_: LineWorld = world) {}

  follow = () => {
    this.users += 1;
    clearTimeout(this.linger);
    if (!this.socket && !this.busy()) this.connect();
    return () => {
      this.users -= 1;
      this.rest();
    };
  };

  /** Tries again now, unless it is up or being tried. */
  retry = () => {
    if (this.phase === "ready" || (!this.users && !this.waiting.size)) return;
    this.looks = 0;
    if (this.busy()) {
      // It is looking already: from now on it says so.
      if (this.quiet) this.say("joining");
      this.quiet = false;
      return;
    }
    this.tries = 0;
    this.connect();
  };

  private busy = () => this.dialing;
  private dialing = false;

  private rest() {
    clearTimeout(this.linger);
    if (this.users || this.waiting.size) return;
    this.linger = setTimeout(() => {
      if (this.users || this.waiting.size) return;
      this.shut();
      this.say("joining");
    }, LINGER_MS);
  }

  private say(phase: LinePhase) {
    if (phase !== this.phase) {
      this.phase = phase;
      this.onPhase?.(phase);
    }
    if (phase !== "joining") for (const go of this.ready.splice(0)) go();
  }

  private trust(trusted: boolean) {
    if (trusted === this.trusted) return;
    this.trusted = trusted;
    this.onTrusted?.(trusted);
  }

  /** The one-time yes, given on the computer itself. */
  async letIn(name: string, ms: number) {
    const { trusted } = await this.ask<{ trusted: boolean }>({ do: "trust", name }, ms);
    this.trust(trusted === true);
    return trusted === true;
  }

  private shut() {
    this.turn += 1;
    clearTimeout(this.timer);
    this.dialing = false;
    this.open = false;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    this.fail();
  }

  private fail() {
    for (const one of this.waiting.values()) {
      clearTimeout(one.timer);
      one.reject(new CodeAway("The connection to the computer broke."));
    }
    this.waiting.clear();
  }

  private connect(quiet = false) {
    this.shut();
    const turn = this.turn;
    this.dialing = true;
    this.quiet = quiet;
    if (!quiet) this.say("joining");
    // Whatever happens, this try ends: a line that opens and says nothing is a computer that sleeps.
    this.timer = setTimeout(() => turn === this.turn && this.ended("asleep"), HELLO_MS);
    this.world_.dial(this.computer).then((socket) => {
      if (turn !== this.turn) return socket?.close();
      if (!socket) return this.broke();
      this.socket = socket;
      let since = Infinity;
      let stopFresh = () => {};
      socket.onmessage = ({ data }) => {
        if (turn !== this.turn) return;
        const said = JSON.parse(String(data)) as Record<string, unknown> | CodeEvent[];
        if (Array.isArray(said)) return this.onEvents?.(said);
        switch (said.is) {
          case "hello":
            void this.world_.prove(this.computer, String(said.nonce)).then((proof) => {
              if (turn !== this.turn) return;
              if (proof) socket.send(JSON.stringify({ prove: proof }));
              else this.trust(false);
              clearTimeout(this.timer);
              since = Date.now();
              stopFresh = this.world_.keepFresh(socket);
              this.dialing = false;
              this.open = true;
              this.looks = 0;
              this.say("ready");
            });
            return;
          case "device":
            return this.trust(said.trusted === true);
          case "number":
            return this.onNumber?.(String(said.number));
          case "no":
            return socket.close();
        }
        const one = this.waiting.get(Number(said.id));
        if (!one) return;
        this.waiting.delete(Number(said.id));
        clearTimeout(one.timer);
        if (typeof said.error === "string") one.reject(new Error(said.error));
        else {
          // Taken out meanwhile.
          if ((said.result as { needs?: string } | null)?.needs === "trust") this.trust(false);
          one.resolve(said.result);
        }
        this.rest();
      };
      socket.onclose = ({ code }) => {
        stopFresh();
        if (turn !== this.turn) return;
        if (Date.now() - since > STEADY_MS) this.tries = 0;
        const phase = CLOSED[code];
        // Its line was up a moment ago: it dials again by itself within seconds.
        if (phase && !(phase === "off" && this.tries > 0 && this.tries < RETRY_MS.length)) this.ended(phase);
        else this.broke();
      };
    }, () => turn === this.turn && this.broke());
  }

  private ended(phase: LinePhase) {
    this.shut();
    this.quiet = false;
    this.say(phase);
    const wait = QUIET_MS[this.looks];
    if (wait === undefined || !this.users || (phase !== "off" && phase !== "asleep")) return;
    const turn = this.turn;
    this.timer = setTimeout(() => {
      // A page behind others looks when it comes back in front.
      if (turn !== this.turn || !this.users || (typeof document !== "undefined" && document.visibilityState !== "visible")) return;
      this.looks += 1;
      this.connect(true);
    }, wait);
  }

  private broke() {
    if (this.quiet && this.phase !== "joining") return this.ended(this.phase);
    this.shut();
    const wait = RETRY_MS[this.tries];
    if (wait === undefined || (!this.users && !this.waiting.size)) return this.say("lost");
    this.tries += 1;
    this.dialing = true;
    this.say("joining");
    const turn = this.turn;
    this.timer = setTimeout(() => turn === this.turn && this.connect(), wait);
  }

  /** Up, or why not. */
  private async up() {
    if (this.open) return;
    // Nobody shows this computer now, and yet something is asked of it.
    if (!this.busy() && (this.phase === "joining" || !this.users)) this.connect();
    if (this.busy()) await new Promise<void>((resolve) => this.ready.push(resolve));
    if (!this.open) throw new CodeAway(awayWords(this.phase));
  }

  async ask<T>(asked: object, ms: number): Promise<T> {
    await this.up();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new CodeAway("The computer didn’t answer in time."));
        this.rest();
      }, ms);
      this.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      this.socket!.send(JSON.stringify({ id, ask: asked }));
    });
  }

  tell(words: object) {
    if (this.open) this.socket!.send(JSON.stringify(words));
  }

  /** Another account on this page: nothing of this one's stays open. */
  end() {
    this.users = 0;
    this.shut();
  }
}

/** Why a computer can't be reached, about "that computer" or its name. */
export function awayWords(phase: LinePhase, name = "That computer") {
  switch (phase) {
    case "off": return `${name} is off, or Spectra isn’t open on it.`;
    case "asleep": return `${name} doesn’t answer. It may be asleep.`;
    case "old": return `Spectra on ${name === "That computer" ? "that computer" : name} needs an update before other devices can work with it.`;
    case "lost": return `Spectra couldn’t get to ${name === "That computer" ? "that computer" : name}. Check that you’re online.`;
    default: return `Connecting to ${name === "That computer" ? "that computer" : name}.`;
  }
}
