/*
 * A model's reasoning comes under short headings of its own ("**Checking the
 * sources**"). The latest one is the line that says what it is on right now.
 */
// Two parts can come glued together: "… is enough.**Refining the layout**".
const HEADING = /(?:^|\n|[.!?…])\s*\*\*([^*\n]{3,120})\*\*(?=\s*(?:\n|$))/g;

export function thinkingHeading(reasoning: string): string | undefined {
  return [...reasoning.matchAll(HEADING)].at(-1)?.[1]?.trim() || undefined;
}
