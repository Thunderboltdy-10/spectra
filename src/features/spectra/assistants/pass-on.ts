import type { SpectraCommands, SpectraEvents } from "../events/contracts";

type Composed = (SpectraCommands & SpectraEvents)["island.compose"];

/**
 * What a page would write in Spectra's own message box, handed to the chat it
 * stands beside. A whole request is said there as the person. The start of one
 * (an email or a passage to ask about) goes to the assistant quietly, and the
 * person asks in their own words. Null when there is nothing to hand over.
 */
export function passedOn({ text = "", references = [], send, thread }: Composed): { say: string } | { note: string } | { ask: true } | null {
  const words = text.trim();
  const about = references.map(({ id, title }) => `"${title}" (artifactId ${id})`).join(", ");
  if (words && (send || (!about && !/\s$/.test(text)))) return { say: thread?.title ? `${words}\n\n(From my Spectra chat "${thread.title}".)` : words };
  if (words || about) return { note: ["The user is about to ask about this, from Spectra.", about ? `Open there: ${about}.` : "", words].filter(Boolean).join("\n") };
  return thread ? null : { ask: true };
}
