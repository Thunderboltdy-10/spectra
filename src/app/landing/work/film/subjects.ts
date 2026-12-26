/*
 * One story, told with a different piece of schoolwork in each subject. A
 * subject brings its own work, edits, words and colours; the beats and the
 * staging are the same for all of them.
 */

type Color = "mint" | "gold" | "violet" | "cyan" | "coral" | "orange" | "plain";
type Box = { key: string; text: string; x: number; y: number; color: Color };
type Link = [from: string, to: string, label?: string];
type Cell = string | number;

export type SubjectId = "economics" | "biology" | "history";

export type Subject = {
  id: SubjectId;
  label: string;
  /** What the piece of work is called until the visitor names it. */
  work: string;
  course: string;
  colours: [a: string, b: string];
  task: string;
  criteria: string[];
  /** The student's own draft, and what happens to it. */
  draft: {
    title: string;
    heading: string;
    opening: string;
    /** A few words of the opening that Spectra makes clearer. */
    clearer: [was: string, now: string];
    point: string;
    /** What Spectra adds to the point, with the number that was asked for. */
    adds: string;
    /** What the student is writing under it meanwhile. */
    own: [had: string, writes: string];
    word: string;
  };
  ask: string;
  source: { title: string; lines: string[] };
  notes: { title: string; lines: string[] };
  board: {
    title: string;
    boxes: Box[];
    /** How many of the boxes are there before Spectra comes. */
    had: number;
    links: Link[];
    /** The friend's note: where it was, where they take it, and what they make it say. */
    note: { was: string; says: string; from: [number, number]; to: [number, number] };
  };
  sheet: {
    title: string;
    tab: string;
    head: [string, string, string];
    rows: [Cell | null, Cell | null, Cell | null][];
    /** What Spectra writes in it, cell by cell. */
    writes: [cell: string, value: Cell][];
    chart: { type: "line" | "column"; title: string; range: string };
  };
  plan: [string, string, string];
  next: { step: string; why: string; other: string };
  agents: {
    reader: { name: string; line: string; notes: { on: string; says: string }[] };
    made: { name: string; line: string; told: string; files: [string, string] };
  };
};

export const SUBJECTS: Subject[] = [
  {
    id: "economics",
    label: "Economics",
    work: "Economics IA",
    course: "Economics HL",
    colours: ["#4f9fe6", "#ff8a5c"],
    task: "Choose a news article from the last year. Use economics to explain what happened and who it affects.",
    criteria: ["Diagram", "Terminology", "Application and analysis", "Key concept", "Evaluation"],
    draft: {
      title: "Commentary",
      heading: "Who pays the sugar tax?",
      opening: "In January the town put a tax of 20 cents on every litre of sugary drink. This commentary looks at who really pays it.",
      clearer: ["looks at who really pays it", "uses elasticity to explain who really pays it"],
      point: "When the price goes up, most people keep buying. They are used to these drinks and few others taste the same. Demand is inelastic,",
      adds: " so in the short run buyers pay most of the tax. In the first year prices rose by 9%, but sales fell by only 2%.",
      own: ["Over time this can change.", " Shops begin to sell more drinks without sugar, and people get used to them."],
      word: "So the tax works slowly, but it does work.",
    },
    ask: "Finish my second point and add a number from the article",
    source: {
      title: "One year of the sugar tax",
      lines: ["Shops expected people to stop buying. Most of them did not.", "Sales fell by only 2% in the first year, while prices rose by 9%.", "A few smaller brands changed their recipes to avoid the tax."],
    },
    notes: { title: "Elasticity", lines: ["How much sales change when the price changes.", "Few other choices: sales change a little.", "Many other choices: sales change a lot."] },
    board: {
      title: "Who pays the tax",
      boxes: [
        { key: "tax", text: "Tax of 20 cents on every litre", x: 0, y: 0, color: "gold" },
        { key: "price", text: "The price goes up by 9%", x: 300, y: 0, color: "coral" },
        { key: "sales", text: "Sales fall by only 2%", x: 600, y: 0, color: "cyan" },
        { key: "buyers", text: "Buyers pay most of the tax", x: 450, y: 210, color: "mint" },
        { key: "sellers", text: "Sellers pay a small part", x: 750, y: 210, color: "violet" },
      ],
      had: 2,
      links: [["tax", "price"], ["price", "sales"], ["sales", "buyers"], ["sales", "sellers"]],
      note: { was: "Who pays?", says: "Say this in the text too!", from: [20, 250], to: [150, 205] },
    },
    sheet: {
      title: "Prices and sales",
      tab: "Sugar tax",
      head: ["Month", "Price (Jan = 100)", "Litres sold (Jan = 100)"],
      rows: [["Jan", 100, 100], ["Apr", 104, 99.4], ["Jul", 107, 98.9], ["Oct", 109, 98.3], ["Dec", 109, 98]],
      writes: [["A8", "Change in price"], ["B8", "=B6-B2"], ["A9", "Change in sales"], ["B9", "=C6-C2"], ["A10", "Elasticity"], ["B10", "=ROUND(B9/B8,2)"]],
      chart: { type: "line", title: "Price and sales after the tax", range: "A1:C6" },
    },
    plan: ["Finish the commentary", "Check the diagram", "Write the evaluation"],
    next: { step: "Explain who pays most of the tax", why: "Your draft stops in the middle of this point.", other: "Finish the diagram" },
    agents: {
      reader: {
        name: "Essay reader",
        line: "Reads a draft against its criteria and says what to fix first.",
        notes: [{ on: "sales fell by only 2%", says: "Good number. Say it is from the article." }, { on: "this can change", says: "Say how long. A year?" }],
      },
      made: { name: "Commentary coach", line: "Checks that every point comes back to the article.", told: "Read my commentary and check that every point comes back to the article. Ask me one question at a time.", files: ["Commentary criteria.pdf", "My last commentary.docx"] },
    },
  },
  {
    id: "biology",
    label: "Biology",
    work: "Biology IA",
    course: "Biology SL",
    colours: ["#36a67d", "#e8b931"],
    task: "Choose a question you can test in the lab. Plan the experiment, collect your data and explain what it shows.",
    criteria: ["Research design", "Data analysis", "Conclusion", "Evaluation"],
    draft: {
      title: "Lab report",
      heading: "How warm does amylase like it?",
      opening: "Amylase is the enzyme in saliva that breaks down starch. I timed how long it needed at six temperatures, from 10 to 60 °C.",
      clearer: ["I timed how long it needed", "I used iodine to time how long it needed"],
      point: "The starch was gone fastest at 40 °C. In the colder tubes the molecules move slowly and meet the enzyme less often,",
      adds: " so the reaction gets faster as the water gets warmer. The textbook gives about 37 °C as the best temperature, close to my result.",
      own: ["At 60 °C the starch never disappeared.", " The enzyme had lost its shape, so the starch no longer fitted into it."],
      word: "Next time I would test every 5 °C between 30 and 50.",
    },
    ask: "Finish my second point and compare it with the textbook",
    source: {
      title: "Enzymes and temperature",
      lines: ["In a warmer liquid the molecules move faster, so they meet the enzyme more often.", "Most enzymes in the human body work best at about 37 °C.", "If it gets much hotter, the enzyme loses its shape and the reaction stops."],
    },
    notes: { title: "Enzymes", lines: ["They make a reaction faster.", "Each one fits only its own substrate.", "Too hot: the shape changes for good."] },
    board: {
      title: "Why the rate changes",
      boxes: [
        { key: "cold", text: "Cold: molecules move slowly", x: 0, y: 0, color: "cyan" },
        { key: "warm", text: "Warmer: they move faster", x: 300, y: 0, color: "gold" },
        { key: "meet", text: "They meet the enzyme more often", x: 600, y: 0, color: "mint" },
        { key: "best", text: "Fastest at about 40 °C", x: 450, y: 210, color: "violet" },
        { key: "hot", text: "Too hot: the enzyme loses its shape", x: 750, y: 210, color: "coral" },
      ],
      had: 2,
      links: [["cold", "warm"], ["warm", "meet"], ["meet", "best"], ["best", "hot"]],
      note: { was: "Why?", says: "The textbook says 37 °C. Close!", from: [20, 250], to: [150, 205] },
    },
    sheet: {
      title: "Results",
      tab: "Amylase",
      head: ["Temperature (°C)", "Rate (1000 / time)", "Time (s)"],
      rows: [[10, null, 300], [20, null, 160], [30, null, 90], [40, null, 55], [50, null, 140]],
      writes: [["B2", "=ROUND(1000/C2,1)"], ["B3", "=ROUND(1000/C3,1)"], ["B4", "=ROUND(1000/C4,1)"], ["B5", "=ROUND(1000/C5,1)"], ["B6", "=ROUND(1000/C6,1)"], ["A8", "Fastest at"], ["B8", "=INDEX(A2:A6,MATCH(MAX(B2:B6),B2:B6,0))"]],
      chart: { type: "line", title: "Rate at each temperature", range: "A1:B6" },
    },
    plan: ["Finish the results", "Write the conclusion", "Check the method"],
    next: { step: "Explain why it gets faster", why: "Your draft stops in the middle of this point.", other: "Finish the diagram" },
    agents: {
      reader: {
        name: "Report reader",
        line: "Reads a report against its criteria and says what to fix first.",
        notes: [{ on: "about 37 °C", says: "Good link. Add the page number." }, { on: "never disappeared", says: "How long did you wait?" }],
      },
      made: { name: "Lab helper", line: "Asks what you expect before each experiment.", told: "Before each experiment, ask me what I think will happen and why. Then help me plan it.", files: ["Practical guide.pdf", "My last lab report.docx"] },
    },
  },
  {
    id: "history",
    label: "History",
    work: "History essay",
    course: "History HL",
    colours: ["#c65a43", "#6273bd"],
    task: "Why did money lose its value in Germany in 1923? Write about 1,000 words and use the class reader.",
    criteria: ["At least two causes", "Evidence for each one", "What historians say", "Your own judgement"],
    draft: {
      title: "Essay",
      heading: "Why did money lose its value?",
      opening: "By the end of 1923 German savings were worth nothing. This essay asks how much of that began in the Ruhr.",
      clearer: ["asks how much of that began in the Ruhr", "argues that the Ruhr made an older problem much worse"],
      point: "French and Belgian troops entered the Ruhr in January. Workers went on strike, and the government paid them with newly printed money,",
      adds: " so prices rose faster than ever before. A loaf of bread went from about 160 marks to about 200 billion in a year.",
      own: ["But the problem was older than the Ruhr.", " Germany had paid for the war with loans and printed money since 1914."],
      word: "The Ruhr did not start the crisis, but it made it impossible to stop.",
    },
    ask: "Finish my second point and add the price of bread",
    source: {
      title: "Germany in 1923",
      lines: ["In January 1923 France and Belgium sent troops into the Ruhr because Germany was behind with its payments.", "In late 1922 a loaf of bread in Berlin cost about 160 marks. In November 1923 it cost about 200 billion.", "In November a new currency, the Rentenmark, took the place of the old one."],
    },
    notes: { title: "The Ruhr, 1923", lines: ["January: French and Belgian troops arrive.", "Workers strike, the government pays them.", "More money printed, prices rise."] },
    board: {
      title: "Causes of the crisis",
      boxes: [
        { key: "war", text: "The war was paid for with loans", x: 0, y: 0, color: "gold" },
        { key: "print", text: "The government prints money", x: 300, y: 0, color: "coral" },
        { key: "prices", text: "Prices rise every day", x: 600, y: 0, color: "violet" },
        { key: "ruhr", text: "1923: troops enter the Ruhr", x: 450, y: 210, color: "cyan" },
        { key: "strike", text: "Workers strike and are still paid", x: 750, y: 210, color: "mint" },
      ],
      had: 2,
      links: [["war", "print"], ["print", "prices"], ["ruhr", "strike"], ["ruhr", "print"]],
      note: { was: "Which came first?", says: "This part starts before 1923!", from: [20, 250], to: [150, 205] },
    },
    sheet: {
      title: "The price of bread",
      tab: "Bread",
      head: ["Month", "Digits in the price", "One loaf (marks)"],
      rows: [["Dec 1922", null, 163], ["Jan 1923", null, 250], ["Jul 1923", null, 3465], ["Sep 1923", null, 1512000], ["Nov 1923", null, 201000000000]],
      writes: [["B2", "=LEN(C2)"], ["B3", "=LEN(C3)"], ["B4", "=LEN(C4)"], ["B5", "=LEN(C5)"], ["B6", "=LEN(C6)"], ["A8", "Times the old price"], ["B8", "=ROUND(C6/C2,0)"]],
      chart: { type: "column", title: "Digits in the price of a loaf", range: "A1:B6" },
    },
    plan: ["Finish the essay", "Check the causes", "Write the ending"],
    next: { step: "Explain what happened in the Ruhr", why: "Your draft stops in the middle of this point.", other: "Finish the causes" },
    agents: {
      reader: {
        name: "Essay reader",
        line: "Reads a draft against its criteria and says what to fix first.",
        notes: [{ on: "about 200 billion", says: "Strong. Say which page it is from." }, { on: "older than the Ruhr", says: "This is your best idea. Say it earlier." }],
      },
      made: { name: "Source checker", line: "Asks who wrote a source, when and why.", told: "When I show you a source, ask me who wrote it, when and why, before you say what you think.", files: ["Class reader.pdf", "Source questions.docx"] },
    },
  },
];
