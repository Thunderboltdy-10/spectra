/*
 * What this page's agents say. Each has one job and does it for real on the
 * little it is given: the examiner counts the points an answer makes, the quiz
 * master checks what was typed. Anything else is answered as what it is.
 */

export type Helper = { id: string; name: string; line: string; asks: string[]; /** Written after the first answer, for the visitor to see how it goes on. */ reply?: string };

/** Ids chosen for the glyph and ink the app draws from them. */
export const HELPERS: Helper[] = [
  { id: "agent-4", name: "Examiner", line: "Sets exam questions and marks your answers.", asks: ["Ask me a 4 mark question on respiration."], reply: "Aerobic respiration uses oxygen and makes more ATP." },
  { id: "agent-2", name: "Quiz master", line: "Asks you questions on a topic until you know it.", asks: ["Quiz me on respiration."], reply: "In the cytoplasm" },
  { id: "agent-1", name: "Essay reader", line: "Reads a draft against its criteria and says what to fix first.", asks: ["Read my conclusion: Yeast respires faster when it is warmer."] },
  { id: "agent-3", name: "Revision planner", line: "Turns what is due into a plan for the days before it.", asks: ["I have 40 minutes a day until the biology test."] },
];

type Turn = { role: "user" | "assistant"; content: string };

const POINTS: { says: RegExp; point: string }[] = [
  { says: /oxygen|\bo2\b|o₂/i, point: "aerobic respiration needs oxygen and anaerobic does not" },
  { says: /\batp\b|energy/i, point: "aerobic respiration makes much more ATP" },
  { says: /ethanol|alcohol/i, point: "without oxygen, yeast makes ethanol" },
  { says: /carbon dioxide|\bco2\b|co₂|water/i, point: "both release carbon dioxide, and only aerobic makes water" },
  { says: /mitochondri|cytoplasm/i, point: "aerobic respiration finishes in the mitochondria" },
];

function mark(said: string) {
  const got = POINTS.filter(({ says }) => says.test(said));
  const missed = POINTS.filter(({ says }) => !says.test(said));
  const score = Math.min(4, got.length);
  if (score === 4) return `**4 out of 4.** You compared both sides, and every point is on the mark scheme.\n\nWant a harder one?`;
  const next = missed.slice(0, 2).map(({ point }) => `- ${point[0]!.toUpperCase()}${point.slice(1)}.`).join("\n");
  return `**${score} out of 4.** ${score ? `You said that ${got.map(({ point }) => point).slice(0, 2).join(", and that ")}.` : "There is no point from the mark scheme in it yet."}\n\nTo get more marks, add:\n\n${next}\n\nTry it again.`;
}

const QUIZ = [
  { asks: "Where in the cell does glycolysis take place?", right: /cytoplasm|cytosol/i, why: "Glycolysis takes place in the **cytoplasm**." },
  { asks: "What takes the electrons at the end of aerobic respiration?", right: /oxygen|\bo2\b|o₂/i, why: "It is **oxygen**, and that is how water is made." },
  { asks: "What two things does yeast make without oxygen?", right: /ethanol|alcohol/i, why: "Yeast makes **ethanol and carbon dioxide**. That is why bread rises." },
];

const PREVIEW = "On this page I only have the example. In your own Spectra I answer from your notes, your files and your criteria.";

export function answerOf(agentId: string, prompt: string, history: Turn[]): string {
  const last = [...history].reverse().find((turn) => turn.role === "assistant")?.content ?? "";
  switch (agentId) {
    case "agent-4":
      if (!last || /harder|another|question/i.test(prompt)) return "**Compare aerobic and anaerobic respiration in yeast.** [4 marks]\n\nWrite your answer here and I'll mark it.";
      return mark(prompt);
    case "agent-2": {
      const at = QUIZ.findIndex(({ asks }) => last.includes(asks));
      if (at < 0) return `First one. ${QUIZ[0]!.asks}`;
      const { right, why } = QUIZ[at]!;
      const next = QUIZ[at + 1];
      return `${right.test(prompt) ? "Yes." : "Not quite."} ${why}\n\n${next ? `Next. ${next.asks}` : "That was the last one. Ask me again when you want more."}`;
    }
    case "agent-1":
      if (!/yeast|warm/i.test(prompt)) return PREVIEW;
      return "The point is right, but it would lose marks under **Conclusion**. Fix these first:\n\n1. Give your numbers. How much more carbon dioxide was there at 40 °C than at 10 °C?\n2. Say where it stops. Your results fall at 50 °C, and you don't mention it.\n3. Say why. Enzymes work faster in the warm, until they are damaged.";
    case "agent-3":
      if (!/minutes|hour|day|test/i.test(prompt)) return PREVIEW;
      return "Here is a plan that fits:\n\n- **Today:** glycolysis and the link reaction, then 10 flashcards.\n- **Tomorrow:** the Krebs cycle. Draw it from memory, then check it.\n- **The day before:** one past paper question, and the cards you got wrong.\n\nWant me to put it in your calendar?";
    default:
      return PREVIEW;
  }
}
