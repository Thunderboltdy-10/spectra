import type { PresentedWorkType } from "@/features/spectra/artifacts/presentation";
import type { WorkPreview } from "@/features/spectra/artifacts/work-preview";

/*
 * One story, told with a different piece of schoolwork in each subject. A
 * subject brings its own papers, figure, words and colours; the beats and the
 * staging are the same for all of them.
 */

type Paper = { type: PresentedWorkType; title: string; nativeFormat?: string; preview: WorkPreview };
export type Kept = { title: string; due: string; soon?: boolean; last: string; next: string; papers: [Paper, Paper] };
export type SubjectId = "economics" | "biology" | "history";
export type BoardNote = { text: string; x: number; y: number; ink: string };

export type Subject = {
  id: SubjectId;
  label: string;
  /** What the piece of work is called until the visitor names it. */
  work: string;
  course: string;
  teacher: string;
  colours: [a: string, b: string];
  brief: { task: string; list: [name: string, marks?: number][] };
  source: { from: string; title: string; before: string; key: string; after: string; more: string };
  notes: { title: string; lines: [string, string, string]; last: string };
  draft: { heading: string; opening: string; before: string; typed: string; found: string; word: string };
  question: string;
  answer: string;
  labels: [string, string][];
  board: { title: string; friend: string; you: BoardNote; leo: BoardNote };
  plan: [string, string, string];
  says: { start: string; next: string };
  coach: { said: string; cites: string }[];
  mark: { score: number; of: number };
  feedback: string;
};

export const FRIEND = "Leo";

export const SUBJECTS: Subject[] = [
  {
    id: "economics",
    label: "Economics",
    work: "Economics IA",
    course: "Economics HL",
    teacher: "Ms Gonzalez",
    colours: ["#4f9fe6", "#ff8a5c"],
    brief: {
      task: "Choose a news article from the last year. Use economics to explain what happened and who it affects.",
      list: [["Diagram", 3], ["Terminology", 2], ["Application and analysis", 3], ["Key concept", 3], ["Evaluation", 3]],
    },
    source: {
      from: "The Harbour Post",
      title: "One year of the sugar tax",
      before: "Shops expected people to stop buying. Most of them did not.",
      key: "Sales fell by only 2% in the first year, while prices rose by 9%.",
      after: "Shop owners say customers complained in the first weeks and then went back to what they always bought. A few smaller brands changed their recipes to avoid the tax.",
      more: "The town says it will use the money for sports grounds and will look at the tax again in two years.",
    },
    notes: {
      title: "Elasticity",
      lines: ["How much sales change when the price changes", "Few other choices: sales change a little", "Many other choices: sales change a lot"],
      last: "A steep line means people keep buying.",
    },
    draft: {
      heading: "Who pays the sugar tax?",
      opening: "In January the town put a tax of 20 cents on every litre of sugary drink. This commentary looks at who really pays it.",
      before: "When the price goes up, most people keep buying. They are used to these drinks and few others taste the same. Demand is inelastic,",
      typed: " so in the short run the buyers pay most of the tax. ",
      found: "In the first year sales fell by only 2%, while prices rose by 9%.",
      word: "Over time this can change. Shops begin to sell more drinks without sugar, and people get used to them.",
    },
    question: "Does the article have a number for this?",
    answer: "Yes. It is in the article.",
    labels: [["Instructions", "from ManageBac"], ["Article", "a PDF from the web"], ["Your draft", "a Word document"], ["Diagram", "on a whiteboard"], ["Class notes", "from OneNote"]],
    board: {
      title: "Sugar tax diagram",
      friend: "On Thursday a friend helps you with the diagram.",
      you: { text: "Paid by buyers", x: 13, y: 40, ink: "#a8371f" },
      leo: { text: "Paid by sellers", x: 13, y: 53.6, ink: "#15694d" },
    },
    plan: ["Find evidence", "Write the last part", "Finish the diagram"],
    says: { start: "5 things in here. You finished the first part on Sunday.", next: "explain who pays most of the tax." },
    coach: [
      { said: "Your diagram shows who pays more. Say it in the text too.", cites: "Commentary criteria" },
      { said: "Good number. Add the date of the article.", cites: "How I mark commentaries" },
    ],
    mark: { score: 12, of: 14 },
    feedback: "Good use of the article. Next time, say more about the long run.",
  },
  {
    id: "biology",
    label: "Biology",
    work: "Biology IA",
    course: "Biology SL",
    teacher: "Mr Weber",
    colours: ["#36a67d", "#e8b931"],
    brief: {
      task: "Choose a question you can test in the lab. Plan the experiment, collect your data and explain what it shows.",
      list: [["Research design", 6], ["Data analysis", 6], ["Conclusion", 6], ["Evaluation", 6]],
    },
    source: {
      from: "Biology, chapter 3",
      title: "Enzymes and temperature",
      before: "In a warmer liquid the molecules move faster, so they meet the enzyme more often.",
      key: "Most enzymes in the human body work best at about 37 °C.",
      after: "If it gets much hotter, the enzyme begins to lose its shape. The starch no longer fits into it, and the reaction slows down and stops.",
      more: "This is called denaturation. Cooling the enzyme down again does not usually bring its shape back.",
    },
    notes: {
      title: "Enzymes",
      lines: ["They make a reaction faster", "Each one fits only its own substrate", "Too hot: the shape changes for good"],
      last: "Like a lock that only takes one key.",
    },
    draft: {
      heading: "How warm does amylase like it?",
      opening: "Amylase is the enzyme in saliva that breaks down starch. I timed how long it needed at six temperatures, from 10 to 60 °C.",
      before: "The starch was gone fastest at 40 °C. In the colder tubes the molecules move slowly and meet the enzyme less often,",
      typed: " so the reaction gets faster as the water gets warmer. ",
      found: "The textbook gives about 37 °C as the best temperature, close to my result.",
      word: "At 60 °C the starch never disappeared. The enzyme had lost its shape, so the starch no longer fitted into it.",
    },
    question: "What does the textbook say is the best temperature?",
    answer: "About 37 °C. It is on this page.",
    labels: [["Instructions", "from ManageBac"], ["Textbook page", "a PDF"], ["Your draft", "a Word document"], ["Graph", "on a whiteboard"], ["Class notes", "from OneNote"]],
    board: {
      title: "Amylase graph",
      friend: "On Thursday a friend helps you with the graph.",
      you: { text: "Molecules move faster", x: 13.5, y: 14, ink: "#15694d" },
      leo: { text: "It loses its shape", x: 68, y: 14, ink: "#a8371f" },
    },
    plan: ["Check the textbook", "Write the conclusion", "Finish the graph"],
    says: { start: "5 things in here. You wrote up the method on Sunday.", next: "explain why it gets faster." },
    coach: [
      { said: "Your graph has a clear peak. Say how sure you are of it.", cites: "IA criteria" },
      { said: "Good link to the textbook. Add the page number.", cites: "How I mark lab reports" },
    ],
    mark: { score: 20, of: 24 },
    feedback: "Clear graph and a good explanation. Next time, repeat each temperature once more.",
  },
  {
    id: "history",
    label: "History",
    work: "History essay",
    course: "History HL",
    teacher: "Mrs Okafor",
    colours: ["#c65a43", "#6273bd"],
    brief: {
      task: "Why did money lose its value in Germany in 1923? Write about 1,000 words and use the class reader.",
      list: [["At least two causes"], ["Evidence for each one"], ["What historians say"], ["Your own judgement"]],
    },
    source: {
      from: "Class reader, page 12",
      title: "Germany in 1923",
      before: "In January 1923 France and Belgium sent troops into the Ruhr because Germany was behind with its payments.",
      key: "In late 1922 a loaf of bread in Berlin cost about 160 marks. In November 1923 it cost about 200 billion.",
      after: "The government told workers in the Ruhr to stop working and kept paying their wages. To do this it printed more money.",
      more: "In November a new currency, the Rentenmark, took the place of the old one, and prices settled.",
    },
    notes: {
      title: "The Ruhr, 1923",
      lines: ["January: French and Belgian troops arrive", "Workers strike, the government pays them", "More money printed, prices rise"],
      last: "Ask: was it already too late in 1922?",
    },
    draft: {
      heading: "Why did money lose its value?",
      opening: "By the end of 1923 German savings were worth nothing. This essay asks how much of that began in the Ruhr.",
      before: "French and Belgian troops entered the Ruhr in January. Workers went on strike, and the government paid them with newly printed money,",
      typed: " so prices rose faster than ever before. ",
      found: "A loaf of bread went from about 160 marks to about 200 billion in a year.",
      word: "But the problem was older than the Ruhr. Germany had paid for the war with loans and printed money since 1914.",
    },
    question: "Is there a number for the price of bread?",
    answer: "Yes. It is in the class reader.",
    labels: [["Instructions", "from ManageBac"], ["Class reader", "a PDF"], ["Your draft", "a Word document"], ["Causes", "on a whiteboard"], ["Class notes", "from OneNote"]],
    board: {
      title: "Causes of the 1923 crisis",
      friend: "On Thursday a friend helps you sort the causes.",
      you: { text: "Before 1923", x: 7, y: 10.5, ink: "#a8371f" },
      leo: { text: "In 1923", x: 66, y: 10.5, ink: "#3f4f9c" },
    },
    plan: ["Find evidence", "Write the older causes", "Put the causes in order"],
    says: { start: "5 things in here. You wrote the opening on Sunday.", next: "explain what happened in the Ruhr." },
    coach: [
      { said: "You have both causes. Say which one mattered more.", cites: "Essay criteria" },
      { said: "Strong number. Say which page of the reader it is from.", cites: "How I mark essays" },
    ],
    mark: { score: 12, of: 15 },
    feedback: "Good evidence and a clear order. Next time, tell me which historian you agree with.",
  },
];

const KEPT: Record<SubjectId | "spanish", Kept> = {
  economics: {
    title: "Economics IA",
    due: "Due in 12 days",
    last: "You found an article.",
    next: "draw the diagram.",
    papers: [
      { type: "document", title: "Commentary", preview: { kind: "text", lines: ["Who pays the sugar tax?", "In January the town put a tax on sugary drinks."] } },
      { type: "sheets", title: "Prices", preview: { kind: "grid", rows: [["Month", "Price", "Sales"], ["Jan", "1.10", "98"], ["Feb", "1.18", "97"], ["Mar", "1.20", "96"]] } },
    ],
  },
  history: {
    title: "History essay",
    due: "Due Monday",
    soon: true,
    last: "The plan is done.",
    next: "write the first paragraph.",
    papers: [
      { type: "document", title: "Plan", preview: { kind: "text", lines: ["How far was the Treaty of Versailles to blame for the crisis of 1923?", "1. What Germany had to pay", "2. The Ruhr"] } },
      { type: "flashcard_deck", title: "Weimar, 1919 to 1923", preview: { kind: "cards", count: 24, fronts: ["Why did France send troops into the Ruhr?"] } },
    ],
  },
  biology: {
    title: "Biology lab report",
    due: "Due in 9 days",
    last: "Your results are in the table.",
    next: "explain the drop after 40 °C.",
    papers: [
      { type: "sheets", title: "Results", preview: { kind: "grid", rows: [["°C", "Rate", "Error"], ["20", "1.8", "0.1"], ["30", "3.4", "0.2"], ["40", "4.9", "0.2"], ["50", "1.2", "0.1"]] } },
      { type: "document", title: "Enzymes report", preview: { kind: "text", lines: ["We measured how fast the enzyme works at five temperatures.", "The rate went up until 40 °C."] } },
    ],
  },
  spanish: {
    title: "Spanish oral",
    due: "Due on 14 May",
    last: "You practised twice this week.",
    next: "learn the last six words.",
    papers: [
      { type: "quiz", title: "Practice questions", preview: { kind: "questions", count: 8, first: "¿Qué se ve en la foto?", options: ["Una fiesta en la calle", "Un mercado"] } },
      { type: "document", title: "Mis notas", preview: { kind: "text", lines: ["En la foto se ve una plaza llena de gente.", "Creo que es una fiesta del barrio."] } },
    ],
  },
};

/** The rest of the shelf: three other pieces of work the same student has open. */
export const keptBeside = (id: SubjectId): Kept[] =>
  (["history", "biology", "economics"] as const).filter((other) => other !== id).slice(0, 2).map((other) => KEPT[other]).concat(KEPT.spanish);
