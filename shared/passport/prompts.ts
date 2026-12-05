/*
 * The passport: what another AI (ChatGPT, Claude, Gemini) knows about a
 * person, brought into Spectra three ways.
 *
 * - everything: one prompt pasted into the other AI. It writes out its memory
 *   and the conversations it thinks matter most. Those it picked itself weigh
 *   little ("light"): the person did not choose them.
 * - project: a prompt pasted inside one project or conversation over there. It
 *   hands that one piece of work over in full; the person chose it.
 * - export: the data export the other app emails (a zip with
 *   conversations.json). The person ticks which conversations to bring.
 *
 * Whatever comes back goes to the Memory agent as a file. It reads it in the
 * background, keeps what still matters in memory and brings the live
 * conversations across as threads of their own.
 */

export type PassportKind = "everything" | "project" | "export";
export type PassportApp = "ChatGPT" | "Claude" | "Gemini" | "Other";

export const PASSPORT_APPS: readonly PassportApp[] = ["ChatGPT", "Claude", "Gemini"];

/** The line that opens a passport the other AI wrote, so a paste is recognised. */
export const PASSPORT_MARK = "SPECTRA PASSPORT";
export const PASSPORT_END = "END OF PASSPORT";

/** What the person pastes into the other AI to bring everything it knows. */
export const EVERYTHING_PROMPT = `I'm moving to a study app called Spectra and want to bring what you know about me. Write out everything you remember or can tell about me from our conversations and your memory. Be specific and complete, and don't make anything up: if you don't know something, leave it out.

Reply with a single code block, nothing before or after it, in exactly this shape:

${PASSPORT_MARK} v1
App: (your name, e.g. ChatGPT, Claude or Gemini)

## About me
Name, age or year, school, country, languages, the subjects or courses I take and at what level, exams I'm preparing for, goals.

## How I like help
How I like explanations, feedback and answers: length, tone, format, what annoys me, what works.

## What I'm working on
Each project, class, essay, application or ongoing piece of work, one per line: what it is, where it got to, what's left.

## Other things worth knowing
Interests, routines, tools I use, anything else that would help someone help me well. Leave out passwords, money, health and other people's private details.

## Conversations worth bringing
Up to 8 of our conversations that matter most: the longest, the ones I keep coming back to, or work that isn't finished. For each:
### (the conversation's title)
When: (roughly when)
About: (one line)
Where it got to: (a short paragraph: what was decided or written, and what's still left, so I can carry on elsewhere)

${PASSPORT_END}`;

/** What the person pastes inside one project or conversation over there. */
export const PROJECT_PROMPT = `I'm moving this work to a study app called Spectra and want to carry on there exactly where we are. Hand this project or conversation over in full. Be specific and don't make anything up.

Reply with a single code block, nothing before or after it, in exactly this shape:

${PASSPORT_MARK} v1
App: (your name, e.g. ChatGPT, Claude or Gemini)
Kind: project
Title: (a short title for this work)

## What this is
The goal, the class or course it's for, deadlines, requirements or criteria.

## Where it got to
What's done, what was decided and why, the current draft or answer in full if it's short (otherwise its outline and the key passages).

## What's left
The open questions and next steps, in order.

## Materials
Sources, files, data, instructions or rubrics we used, with the details that matter.

## How I work on this
Anything about how I like help on this piece of work.

${PASSPORT_END}`;

export type ExportGuide = { app: "ChatGPT" | "Claude"; steps: readonly string[] };

/** Where each app hides its export. Gemini's export is not a conversation file, so it uses the prompts. */
export const EXPORT_GUIDES: readonly ExportGuide[] = [
  {
    app: "ChatGPT",
    steps: [
      "Open ChatGPT, then Settings, then Data controls.",
      "Choose Export data and confirm. ChatGPT emails you a link, usually within minutes.",
      "Download the zip and drop it here as it is.",
    ],
  },
  {
    app: "Claude",
    steps: [
      "Open Claude, then Settings, then Privacy.",
      "Choose Export data. Claude emails you a link.",
      "Download the zip and drop it here as it is.",
    ],
  },
];

/** The app a pasted passport says it came from, or the one the person chose. */
export function passportApp(text: string, fallback: PassportApp = "Other"): PassportApp {
  const line = /^\s*App:\s*(.+)$/im.exec(text)?.[1]?.toLowerCase() ?? "";
  if (line.includes("chatgpt") || line.includes("openai") || /\bgpt\b/.test(line)) return "ChatGPT";
  if (line.includes("claude") || line.includes("anthropic")) return "Claude";
  if (line.includes("gemini") || line.includes("google")) return "Gemini";
  return fallback;
}

/** True when a paste looks like something an AI wrote back from one of the prompts. */
export function looksLikePassport(text: string) {
  return text.includes(PASSPORT_MARK) || /^##\s+(About me|What this is|Where it got to)/im.test(text);
}

/** The passport from a paste: from its mark to its end when both are there, else the whole paste. */
export function passportBody(text: string) {
  const start = text.indexOf(PASSPORT_MARK);
  const end = text.lastIndexOf(PASSPORT_END);
  const body = start >= 0 ? text.slice(start, end > start ? end + PASSPORT_END.length : undefined) : text;
  // Copied with the code block's fences around it: they are not the passport.
  return body
    .replace(/\u0000/g, "")
    .replace(/^\s*```[\w-]*[ \t]*\n/, "")
    .replace(/\n\s*```\s*$/, "")
    .trim();
}

/** What a paste of the project prompt calls its work. */
export function passportTitle(text: string) {
  return /^\s*Title:\s*(.+)$/im.exec(text)?.[1]?.trim().slice(0, 88) || undefined;
}

/** The message the Memory agent receives with the passport attached. */
export function passportMessage(kind: PassportKind, app: PassportApp, extra?: { title?: string; chosen?: number; listed?: number }) {
  const from = app === "Other" ? "another AI" : app;
  if (kind === "project")
    return `Here's a project I'm bringing from ${from}${extra?.title ? `: ${extra.title}` : ""}. It's attached. Keep what matters and bring the conversation across so I can carry on here.`;
  if (kind === "export")
    return `Here's my ${from} export. I ticked ${extra?.chosen ?? "some"} conversation${extra?.chosen === 1 ? "" : "s"} to bring${extra?.listed ? `; the titles of ${extra.listed} others are listed for context only` : ""}. It's attached. Keep what matters and bring the ones I ticked across.`;
  return `Here's my passport from ${from}. It's attached. Keep what still matters, and bring across only the conversations I'm clearly still working on.`;
}
