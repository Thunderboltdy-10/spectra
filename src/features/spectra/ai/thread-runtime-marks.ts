/** The runtimes a conversation can answer with (07, "Switching runtime"). */
export type RuntimeId = "spectra" | "codex" | "claude";

export function isRuntimeId(value: unknown): value is RuntimeId {
  return value === "spectra" || value === "codex" || value === "claude";
}

type MarkedMessage = { _id: string; role: string; metadata?: unknown };

function answeredWith(metadata: unknown): { runtime: RuntimeId; moved: boolean } | undefined {
  const value = metadata && typeof metadata === "object" ? (metadata as { answeredWith?: unknown; finishedWith?: unknown }) : undefined;
  return value && isRuntimeId(value.answeredWith) ? { runtime: value.answeredWith, moved: typeof value.finishedWith === "string" } : undefined;
}

/**
 * Where the conversation changed runtime: above the message whose reply came
 * from a different runtime than the reply before it. The thread's chosen
 * runtime stands in for a reply still to come, so a switch shows at once.
 * A reply that moved to another runtime by itself already says so, and a
 * reply saved before runtimes were recorded marks nothing.
 */
export function runtimeMarks(messages: readonly MarkedMessage[], chosen: RuntimeId | undefined): { before: Map<string, RuntimeId>; atEnd?: RuntimeId } {
  const before = new Map<string, RuntimeId>();
  let previous: { runtime: RuntimeId; moved: boolean } | undefined;
  messages.forEach((message, index) => {
    if (message.role === "assistant") {
      previous = answeredWith(message.metadata) ?? previous;
      return;
    }
    if (message.role !== "user") return;
    let reply: RuntimeId | undefined;
    let later = false;
    for (const other of messages.slice(index + 1)) {
      if (other.role === "user") {
        later = true;
        break;
      }
      if (other.role === "assistant") reply ??= answeredWith(other.metadata)?.runtime;
    }
    const coming = reply ?? (!later && !previous?.moved ? chosen : undefined);
    if (previous && coming && coming !== previous.runtime) before.set(message._id, coming);
  });
  const last = messages.at(-1);
  const atEnd = last?.role === "assistant" && previous && !previous.moved && chosen && chosen !== previous.runtime ? chosen : undefined;
  return { before, ...(atEnd ? { atEnd } : {}) };
}
