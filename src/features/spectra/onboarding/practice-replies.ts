/*
 * What the island says while Setup shows it (08): a few conversations of a
 * made-up week, worded, timed and drawn as Spectra's own replies are. The one
 * about tonight answers from the two before it without being told about
 * either, which is the point it is there to make. Anything else a person
 * tries is answered honestly: their own things aren't read yet.
 */

export type PracticeReply = {
  title: string;
  /** What it says it is doing, and for how long. */
  steps: readonly { label: string; ms: number }[];
  /** How it thinks out loud before it answers. */
  thought?: string;
  text: string;
};

const DAY = 86_400_000;
/** A weekday a few days from now, as someone says it. */
const dayIn = (days: number, now: number) => (days === 1 ? "tomorrow" : new Date(now + days * DAY).toLocaleDateString("en-GB", { weekday: "long" }));
const cap = (word: string) => word.replace(/^./, (letter) => letter.toUpperCase());

export const LESSON = {
  week: "What do I have due this week?",
  cards: "Make flashcards from my biology notes",
  move: "Move the maths to Sunday",
  tonight: "What should I start with tonight?",
} as const;

/** Ready to try, under "Your turn". */
export const TRY_THESE = ["Quiz me on photosynthesis", "Help me start my essay", "Plan my weekend"] as const;

const row = (hue: string, when: string, what: string, note: string) =>
  `<div style="display:flex;align-items:center;gap:14px;padding:9px 0"><span style="width:4px;height:30px;border-radius:2px;background:var(--${hue})"></span><span style="width:86px;color:var(--muted)">${when}</span><span style="flex:1"><strong style="font-weight:600">${what}</strong><br/><span style="color:var(--muted);font-size:13px">${note}</span></span></div>`;

const card = (hue: string, front: string, back: string) =>
  `<div style="flex:1;min-width:150px;padding:14px;border-radius:12px;background:var(--wash-${hue})"><strong style="font-weight:600">${front}</strong><p style="margin:8px 0 0;color:var(--muted);font-size:13px">${back}</p></div>`;

const html = (title: string, lines: string[]) => ["```html " + title, ...lines, "```"].join("\n");

export function practiceReply(prompt: string, now = Date.now(), earlier: readonly string[] = []): PracticeReply {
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
          ? "The twelve flashcards from your other thread are ready, so go through them once now: fifteen minutes. Maths is on Sunday since you moved it, so it can wait."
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
  if (/\bmove\b|resched|sunday/.test(said))
    return {
      title: "Due this week",
      steps: [{ label: "Moving Maths problem set", ms: 900 }],
      text: `Moved. Maths is on Sunday at 10:00 now, and I kept the hour free around it. ${maths} evening is yours again.`,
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

function shorten(prompt: string) {
  const clean = prompt.replace(/\s+/g, " ").trim();
  return clean.length <= 34 ? clean : `${clean.slice(0, 34).replace(/\s+\S*$/, "")}…`;
}
