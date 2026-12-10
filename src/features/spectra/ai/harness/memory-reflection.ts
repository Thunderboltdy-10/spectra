import { MEMORY_ALWAYS_GUIDE_CHARS, MEMORY_CAPS, MEMORY_TIDY_FROM, alwaysLoadedChars, type MemoryChange, type MemoryHead } from "../../../../../shared/memory-files";
import { callSpectraModel, type ModelRequest } from "./model";

/*
 * Notes keep themselves current. After a run one small call reads the exchange
 * against what is already written and returns the few changes worth keeping,
 * usually none. It happens after the reply has gone out, so nothing waits on it,
 * and a failure costs nothing.
 */

export type ReflectionRequest = {
  prompt: string;
  runtime?: ModelRequest["runtime"];
  reply: string;
  /** Where this happened, for scoping a preference. */
  context?: string;
  /** The workspace the conversation is in, so a topic that belongs to it can be read there. */
  place?: { id: string; title: string };
  head: MemoryHead;
  /** Typed into their notes on purpose: it is kept, not weighed. */
  told?: boolean;
};

export type MemoryReflector = (request: ReflectionRequest, signal: AbortSignal) => Promise<MemoryChange[]>;

const SYSTEM = `You keep the notes Spectra, a study and teaching workspace, has about one user. You read one exchange and decide if the notes should change. Usually they should not.

Reply with JSON only: {"changes": [...]}. Most of the time that is {"changes": []}.

The files:
- about (limit ${MEMORY_CAPS.about} characters): who they are, what they study or teach, their exams and goals, the projects they are in the middle of. Short lines of plain fact.
- preferences (limit ${MEMORY_CAPS.preferences} characters): how they want Spectra to work. Every line starts with where it applies: "Everywhere: ...", "Word documents: ...", "Biology notes: ...".
- topics (limit ${MEMORY_CAPS.topic} characters each): a longer note on one matter that will come up again (an application, an exam, a long project). Only its summary is in view until Spectra opens it. Add to the topic a matter already has rather than starting a second one: there is no fixed number, but every topic is one more line Spectra reads before every message, so a new one has to earn it.

Keep something only if it would still matter in a month, and a good assistant would be embarrassed to forget it.
- Keep: who they are, stable facts about their life at school or work, goals and dates, standing likes and dislikes.
- Keep where their work stands when they say so: an assignment, test or task done, handed in, cancelled, moved to another date or not theirs ("Biology IA: handed in, 27 Nov"). Spectra is their workspace: Home, reminders and every conversation read these notes, so a line like this stops Spectra suggesting that work again. Write it in the topic about that work when there is one, replacing what it said was left, so no note still calls it in progress. Change the line when it changes; remove it once it no longer matters.
- Keep corrections of how Spectra behaved, at the narrowest scope the user meant. A complaint about one document or class is scoped to that document or class. It becomes "Everywhere" only if they said always, or the same complaint is already noted for another context.
- Do not keep: the task itself (only where it stands, as above), things that are already in their artifact, what you inferred from a single request, anything said in passing, one-off wording choices.
- Never keep passwords, health, money, or anything about other people's private lives unless the user plainly asked you to remember it.
- If what they said replaces a line, change that line. Do not add a second one that disagrees with it.

A change is one of:
{"file": "about" | "preferences", "add": "new line"}
{"file": "about" | "preferences", "find": "exact text", "replace": "new text"}
{"file": "about" | "preferences", "rewrite": "the whole file, shorter"} — only when the notes ask to be tidied (below)
{"file": "topic", "slug": "short-slug", "title": "Title", "summary": "One line that says when to open it", "add": "new line"}
A new topic about the workspace this happened in (when one is named below) can add "load": "place", "placeIds": ["its id"], so it is read whenever they work there. Never set "load": "always": that is the user's call.

When the notes say they need tidying, make one rewrite of the fullest file, even if the exchange adds nothing: merge lines that say the same thing, drop work that was finished or cancelled over a month ago and anything a newer line replaced, and shorten wording. Keep every preference the user set and every date still ahead. Never drop a fact just to save space.

Write in the user's language. Write notes, not sentences about the conversation.`;

/** Whether the notes have grown enough to tidy, in words for the reflection; empty when they have not. */
export function tidyNote(head: MemoryHead) {
  const weight = alwaysLoadedChars(head);
  const full = (["about", "preferences"] as const).filter((file) => head[file].length > MEMORY_CAPS[file] * MEMORY_TIDY_FROM);
  if (weight <= MEMORY_ALWAYS_GUIDE_CHARS * MEMORY_TIDY_FROM && !full.length) return "";
  return `The notes need tidying: Spectra reads ${weight} characters before every message (aim for under ${Math.round(MEMORY_ALWAYS_GUIDE_CHARS * MEMORY_TIDY_FROM)})${full.length ? `, and ${full.join(" and ")} ${full.length > 1 ? "are" : "is"} past half ${full.length > 1 ? "their limits" : "its limit"}` : ""}.`;
}

function describe(request: ReflectionRequest) {
  const { head } = request;
  return [
    `Notes now:\n<about chars="${head.about.length}">\n${head.about || "(empty)"}\n</about>\n<preferences chars="${head.preferences.length}">\n${head.preferences || "(empty)"}\n</preferences>`,
    head.topics.length
      ? `Topics:\n${head.topics.map((topic) => `- ${topic.slug} (${topic.chars} chars${topic.load && topic.load !== "ask" ? `, read ${topic.load === "always" ? "always" : "in its workspace"}` : ""}): ${topic.summary}`).join("\n")}`
      : "",
    tidyNote(head),
    request.context ? `Where this happened: ${request.context}` : "",
    request.place ? `Workspace: ${request.place.title} (id ${request.place.id})` : "",
    ...(request.told
      ? [
          `The user typed this into their notes on purpose, for Spectra to remember. Keep it: at least one change, in their meaning, written as a note (a fact in about, how they want Spectra to work in preferences, a matter that will come up again in a topic). Leave out only what the rules above never keep.\n${request.prompt.slice(0, 4_000)}`,
        ]
      : [`The user wrote:\n${request.prompt.slice(0, 3_000)}`, `Spectra replied (cut short):\n${request.reply.slice(0, 1_200)}`]),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function parseReflection(raw: string): MemoryChange[] {
  const match = /\{[\s\S]*\}/.exec(raw);
  if (!match) return [];
  try {
    const changes = (JSON.parse(match[0]) as { changes?: unknown }).changes;
    if (!Array.isArray(changes)) return [];
    return changes
      .filter((change): change is MemoryChange => {
        const file = (change as MemoryChange | null)?.file;
        return file === "about" || file === "preferences" || file === "topic";
      })
      .map((change) => (change.load === "always" ? { ...change, load: undefined } : change))
      .slice(0, 4);
  } catch {
    return [];
  }
}

/** Small talk and bare confirmations carry nothing worth a call. */
export function worthReflecting(prompt: string) {
  const words = prompt.trim().split(/\s+/).filter(Boolean);
  // "IA's done", "handed it in": short, and exactly what Home must not suggest again.
  return words.length >= 4 || (words.length >= 2 && WORK_STATE.test(prompt));
}

const WORK_STATE = /\b(done|finished|submitted|handed (it )?in|turned in|cancell?ed|postponed|moved|not mine|dropped)\b/i;

export const modelMemoryReflector: MemoryReflector = async (request, signal) => {
  const turn = await callSpectraModel({
    runtime: request.runtime,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: describe(request) },
    ],
    reasoning: "none",
    // A tidy rewrites a whole file: room for it, only when one is due.
    maxTokens: tidyNote(request.head) ? 1_800 : 500,
    signal,
    title: "Spectra memory",
  });
  return parseReflection(turn.text);
};
