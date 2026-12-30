/*
 * What the island says while Setup shows it (08): the chat of a made-up work,
 * an economics commentary, and a few things to try beside it, worded, timed
 * and drawn as Spectra's own replies are. The one the island is shown with is
 * a job for two: Spectra reads the paragraph while a helper looks for
 * sources, and both end in the work's chat. Anything else a person tries is
 * answered honestly: their own things aren't read yet.
 */

export type PracticeReply = {
  title: string;
  /** What it says it is doing, and for how long. */
  steps: readonly { label: string; ms: number }[];
  /** How it thinks out loud before it answers. */
  thought?: string;
  text: string;
  /** Someone who works beside the chat meanwhile, and what comes back to it. */
  helper?: { name: string; about: string; doing: string; /** How long it goes on once the reply is written. */ ms: number; report: string; /** What Spectra says when it is back. */ then: string };
};

/** The work Setup shows the island with: the same one its picture shows (setup-picture.tsx). */
export const PRACTICE_WORK = {
  title: "Economics commentary",
  before: [
    { role: "user", content: "Is my introduction clear enough?" },
    { role: "assistant", content: "Yes. It says what changed and when, and it names the good. I'd only move the date to the first line.\n\nThe second paragraph is next: who really pays the tax." },
  ],
} as const;

const DAY = 86_400_000;
/** A weekday a few days from now, as someone says it. */
const dayIn = (days: number, now: number) => (days === 1 ? "tomorrow" : new Date(now + days * DAY).toLocaleDateString("en-GB", { weekday: "long" }));
const cap = (word: string) => word.replace(/^./, (letter) => letter.toUpperCase());

/** What the island is shown doing, in that work's chat. */
export const LESSON = "Check my second paragraph, and find me two sources";

/** Ready to try, under "Your turn": what goes on in the work's chat, and what starts one of its own. */
export const TRY_THESE: readonly { text: string; work?: true }[] = [{ text: "What should I do next?", work: true }, { text: "Make my introduction shorter", work: true }, { text: "Quiz me on photosynthesis" }];

const row = (hue: string, when: string, what: string, note: string) =>
  `<div style="display:flex;align-items:center;gap:14px;padding:9px 0"><span style="width:4px;height:30px;border-radius:2px;background:var(--${hue})"></span><span style="width:86px;color:var(--muted)">${when}</span><span style="flex:1"><strong style="font-weight:600">${what}</strong><br/><span style="color:var(--muted);font-size:13px">${note}</span></span></div>`;

const card = (hue: string, front: string, back: string) =>
  `<div style="flex:1;min-width:150px;padding:14px;border-radius:12px;background:var(--wash-${hue})"><strong style="font-weight:600">${front}</strong><p style="margin:8px 0 0;color:var(--muted);font-size:13px">${back}</p></div>`;

const html = (title: string, lines: string[]) => ["```html " + title, ...lines, "```"].join("\n");

/** `earlier`: the threads there are already. `inWork`: it was said in the work's own chat. */
export function practiceReply(prompt: string, now = Date.now(), earlier: readonly string[] = [], inWork = false): PracticeReply {
  if (inWork) return workReply(prompt);
  const test = cap(dayIn(3, now));
  const essay = cap(dayIn(5, now));
  const maths = cap(dayIn(2, now));
  const said = prompt.toLowerCase();

  if (/tonight|start with|first/.test(said) && !/essay/.test(said)) {
    const both = earlier.some((title) => /flashcards/i.test(title));
    return {
      title: "What to start with tonight",
      steps: [
        { label: "Reading your other threads", ms: 700 },
        { label: "Looking at your calendar", ms: 600 },
      ],
      text: [
        `**Biology.** The test is on ${test}, and it's the nearest thing that needs more than one evening.`,
        "",
        both
          ? "The twelve flashcards from your other thread are ready, so go through them once now: fifteen minutes."
          : "Twenty minutes with your cell respiration notes is enough for tonight.",
        "",
        `Then write the first paragraph of the English essay while it's fresh. That one is due on ${essay}.`,
      ].join("\n"),
    };
  }
  if (/\bdue\b|this week|homework/.test(said))
    return {
      title: "Due this week",
      steps: [
        { label: "Reading your tasks", ms: 1_100 },
        { label: "Checking your calendar", ms: 1_300 },
        { label: "Reading your teacher's comments", ms: 1_500 },
      ],
      text: [
        "Three things, and one of them is close.",
        "",
        html("Your week", [
          "<div>",
          row("orange", maths, "Maths problem set", "Questions 1 to 14, about an hour"),
          row("green", test, "Biology test", "Cell respiration. Your notes cover three of the four stages"),
          row("blue", essay, "English essay", "You have a plan and two paragraphs"),
          "</div>",
        ]),
        "",
        "I'd do the maths first, since it's short, and leave two evenings for biology.",
      ].join("\n"),
    };
  if (/flash ?cards?/.test(said))
    return {
      title: "Biology flashcards",
      steps: [
        { label: "Reading Cell respiration notes", ms: 1_600 },
        { label: "Reading your last test", ms: 1_300 },
        { label: "Writing twelve cards", ms: 3_400 },
      ],
      text: [
        "Twelve cards, from your own notes. I put the electron transport chain first: it's where you lost marks last time.",
        "",
        html("The first three", [
          `<div style="display:flex;flex-wrap:wrap;gap:10px">`,
          card("green", "Where does glycolysis happen?", "In the cytoplasm. It needs no oxygen."),
          card("blue", "What does NADH carry?", "Electrons, to the transport chain."),
          card("violet", "What is the last electron acceptor?", "Oxygen. It becomes water."),
          "</div>",
        ]),
      ].join("\n"),
    };
  if (/quiz|test me/.test(said))
    return {
      title: "Photosynthesis quiz",
      steps: [
        { label: "Looking for what you have on it", ms: 900 },
        { label: "Writing a question", ms: 1_000 },
      ],
      text: "First one.\n\n**Where do the light-dependent reactions happen?**\n\n1. In the stroma\n2. In the thylakoid membranes\n3. In the mitochondria\n\nOnce your notes are here I'll ask from those, and remember which ones you miss.",
    };
  if (/essay|write|draft/.test(said))
    return {
      title: "Starting the essay",
      steps: [
        { label: "Reading the task", ms: 800 },
        { label: "Looking for your notes", ms: 1_000 },
      ],
      text: "Let's get one honest sentence down first: what do you actually think, and why would someone disagree?\n\nWrite that to me however it comes out. I'll keep it in your own words, and we'll build the first paragraph around it. The essay itself opens in your Library, so nothing you write is lost in a chat.",
    };
  if (/plan|weekend|organi/.test(said))
    return {
      title: "Your weekend",
      steps: [
        { label: "Looking at your calendar", ms: 800 },
        { label: "Finding free hours", ms: 900 },
      ],
      text: `Saturday morning is free, so I'd put the English essay there, from 10:00 to 12:00. Maths goes on Sunday, an hour before lunch.\n\nThat leaves both afternoons alone. Say so and I'll put them in your calendar.`,
    };
  return {
    title: shorten(prompt),
    steps: [{ label: "Reading your message", ms: 700 }],
    text: "This one is only practice: I can't see your things yet, so I'd be guessing.\n\nAs soon as we're done here, ask me this again. I'll answer it from what's really yours.",
  };
}

/** In the work's chat it knows the commentary, its figures and where it stands. */
function workReply(prompt: string): PracticeReply {
  const said = prompt.toLowerCase();
  const title = PRACTICE_WORK.title;
  if (/source|paragraph/.test(said))
    return {
      title,
      steps: [
        { label: "Reading your commentary", ms: 1_300 },
        { label: "Asking a helper for the sources", ms: 900 },
        { label: "Comparing it with your price data", ms: 1_600 },
      ],
      text: [
        "It says the tax raised the price, but not **who pays it**. Your own figures answer that: the price went up by a third and sales only fell by about a fifth, so buyers pay most of it.",
        "",
        "Add that as one sentence after your graph, and the paragraph is done. The sources are on their way.",
      ].join("\n"),
      helper: {
        name: "Sources",
        about: "Two sources on what a sugar tax does to prices",
        doing: "Searching the web",
        ms: 3_400,
        report: "Two that fit:\n\n1. A study of what shops charged before and after a sugar tax.\n2. A government report on how much less was sold.\n\nBoth are free to read, and both give their figures.",
        then: "Both sources are here. The study goes with the sentence you're adding, and the report fits your evaluation.\n\n**Next:** explain the second graph.",
      },
    };
  if (/next|now what|left/.test(said))
    return {
      title,
      steps: [{ label: "Looking at where it stands", ms: 900 }],
      text: "**Explain the second graph.** It's the only part missing: which curve moves, and why the new price is higher.\n\nThree or four sentences are enough. Write them however they come out, and I'll read them with you. It's due on Friday, so there's time.",
    };
  if (/short|introduction|intro/.test(said))
    return {
      title,
      steps: [
        { label: "Reading your introduction", ms: 900 },
        { label: "Cutting what is said twice", ms: 1_400 },
      ],
      text: "Two sentences instead of four:\n\n> In March the government raised the tax on sugary drinks by a third. This commentary asks who really pays it: the companies or the people who buy them.\n\nThe rest came back in your first paragraph anyway. Shall I put it in?",
    };
  return {
    title,
    steps: [{ label: "Reading your message", ms: 700 }],
    text: "This work is only practice, so I'd be guessing here.\n\nAs soon as we're done, start a work of your own and ask me this in its chat. I'll answer from what's really in it.",
  };
}

function shorten(prompt: string) {
  const clean = prompt.replace(/\s+/g, " ").trim();
  return clean.length <= 34 ? clean : `${clean.slice(0, 34).replace(/\s+\S*$/, "")}…`;
}
