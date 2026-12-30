import type { AgentSessionCommand, AgentSessionError, AgentSessionNews, AgentSessionReady } from "../../../../../../shared/agent-session";
import type { OpenWire } from "../session-runtime";

type Command = Extract<AgentSessionCommand, { id: string }>;

/** A computer with Spectra for desktop on it: takes the commands, and says what a test tells it to. */
export function pretendComputer(given: { id?: string; older?: boolean; projects?: boolean; keeps?: string[]; /** What its program says before it has begun. */ first?: AgentSessionNews[]; refuse?: (command: Command) => AgentSessionError | null } = {}) {
  const commands: Command[] = [];
  const sayings: Command[] = [];
  let frames: ((frame: Record<string, unknown>) => void) | null = null;
  let close: ((reason: string) => void) | null = null;
  let held: Array<Record<string, unknown>> = [];
  let live: AgentSessionReady["live"] = null;
  let opened = 0;
  let dials = 0;
  let away = false;
  const tell = (...news: AgentSessionNews[]) => {
    for (const each of news) {
      const event = { ...each, seq: held.length + 1, at: 0 };
      held.push(event);
      frames?.({ re: "event", event });
    }
  };
  /** What happens after a message was taken in. */
  let onSay: (command: Extract<Command, { do: "say" }>, turn: number) => void = (command) => tell({ is: "words", partId: "p", text: "Done." }, { is: "turn-done", messageId: command.messageId, end: "finished" });
  /** What happens after a tool's answer was taken in. */
  let onResult: () => void = () => undefined;
  const open: OpenWire = async (_account, _provider, on) => {
    dials += 1;
    if (away) throw new Error("Bridge isn't connected on your computer.");
    let attached = false;
    const line = (frame: Record<string, unknown>) => queueMicrotask(() => on.frame(frame));
    const mine = (frame: Record<string, unknown>) => attached && line(frame);
    frames = mine;
    close = (reason) => {
      if (frames === mine) frames = null;
      on.close(reason);
    };
    queueMicrotask(on.open);
    return {
      close: () => {
        if (frames === mine) frames = null;
      },
      send: (raw) => {
        const frame = raw as { session?: unknown } & Command;
        if (frame.session && !frame.do) {
          if (given.older) return line({ relay: "error", detail: "bad request" });
          return line({ re: "ready", ability: { version: 1, providers: ["codex", "claude"], projects: given.projects !== false }, computerId: given.id ?? "pc", computer: "Studio PC", live, projects: [{ projectId: "snake", name: "Snake game" }] });
        }
        commands.push(frame);
        const refused = given.refuse?.(frame);
        if (refused) return line({ re: "refused", id: frame.id, error: refused });
        if (frame.do === "attach") {
          if (frame.openId !== live?.openId) return line({ re: "refused", id: frame.id, error: { kind: "gone", message: "gone" } });
          attached = true;
          for (const event of held.slice(frame.after)) mine({ re: "event", event });
        }
        line({ re: "done", id: frame.id });
        if (frame.do === "start") {
          attached = true;
          opened += 1;
          held = [];
          const resume = frame.session.resume?.sessionId;
          const resumed = Boolean(resume && (given.keeps ?? [resume]).includes(resume));
          const sessionId = resumed ? resume! : `s${opened}`;
          live = { openId: `o${opened}`, provider: "claude", sessionId, seq: 0, status: "ready", settings: frame.session.settings, project: null } as never;
          tell(...(given.first ?? []), { is: "started", openId: `o${opened}`, sessionId, resumed, model: "haiku", apiKey: false });
        }
        if (frame.do === "tool-result") onResult();
        if (frame.do === "say") {
          sayings.push(frame);
          onSay(frame, sayings.length);
        }
      },
    };
  };
  return {
    open,
    tell,
    commands,
    done: () => commands.map((command) => command.do),
    said: () => sayings.map((command) => (command as { text: string }).text),
    says: () => sayings as Array<Extract<Command, { do: "say" }>>,
    onSay: (next: typeof onSay) => (onSay = next),
    onResult: (next: typeof onResult) => (onResult = next),
    drop: () => close?.("Bridge isn't connected on your computer."),
    restart: () => {
      live = null;
      held = [];
    },
    away: (now: boolean) => (away = now),
    dials: () => dials,
  };
}
