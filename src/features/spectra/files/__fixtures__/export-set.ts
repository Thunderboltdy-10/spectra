import { inkNodeFrame, packInto, type InkPoints } from "../../whiteboard/ink";
import type { PracticeAnswer } from "../../data/practice";

/*
 * One small set of works that holds everything an export has to carry: every
 * type, every kind of embed, equations, tables, notes, ink and pictures. The
 * tests and the export lab (/dev/exports) read the same set.
 */

type Json = Record<string, unknown>;
type Node = { type: string; attrs?: Json; content?: Node[]; text?: string; marks?: Json[] };

export const HILLS = "iVBORw0KGgoAAAANSUhEUgAAAWgAAADcBAMAAACv5yYxAAAAElBMVEXf6vXywU56mlyKl6hreo+oUDwEJsitAAAD3ElEQVR42u2cQW4bMQxFOZQWXbqr7ooiJxDgCxBBD94j9AhddmdtC7RQFw2aOLXH0uhT1qSfi8Qz1iAP3yRFUXJEaDQajUaj0Wg0Go1G+2PLfEQHETntCno5PL1Yw9ZJmeX9bqCfmVepdVbmNeqpoA+rl3NCL7VJQucV+rrUOvOUscwPfai6NRf0Uj/16cxCX5N6shmxznTuym2h0mNc+sptKu2wGFmoNKF3Cn1oeYNKE5rQhCb0G4Y2HEdueaMHOsYdKm1IqenTK94hgvOP0nJf+8LQdqZ0/PvDM31kLLShs94OA7E03NUu70D6R4OFrQ8+Pv3++A1E8uNdtadrn9BAqUt9IgydQvtKnaefEUv1jKOd3uGaqjMW2jwK1FIp9EboePUCKXXGprzHsytYKJ7H4mknpWnJNczboOPqJYb6hD6k8vnV9c8vMvRkTewXGlyAlJNLlWeey3KuEVedIU4Pbb5tGxfoiIrnkdDm3SFjIK46Qpwa2vo7qGk0dOyfWkMYDW39zerULbXeo2kRxkLH7tIrJBE5DoW27s2MBIhFRQldKXXobGxtgLbufaOESHt6p9ZhGAYdpXcVlCAzjCL3Da2hRxsGQcfeAeGlvMcx0NY7IoFKEL1fAz+MgI69QxKq2lPs9r217JQEf+jYOyjBCmsFn5Owli2pMHsghkuyHp2hY+ewBFx5KfoUjTU174MrdOz8RBJykavw40rWpGiYOBATtJ+gYO+4PDRgN+cVf5jN6tJdR9pTtNCXBidww0kdTg1amweEKQMxCbi3p3Dv+Gf4TSWDC7RJT0snwduoihf61QMVOgYHaJOOJnaokfE4WSAmwffZ1cE7Xj5S+ckHNLRJx15j8tjSUA+hnx+qVjBgoU06Djkll90jneV8ZUBCb9wgjNXpbkPaU69vWFhzIksw6M07sbF5ogswaJPth8JbS4o0QSAGtwduDIyfNjProfmRD98hShv+SyAAqdUnDM8PM6LTnnoJncWvJtShX6YAOYg6eUcWx/JbfbyjiGee1LmErpNa5xK6Tmr1PrvtkfbUwzuy+C6F1cE7ijjXLDqd0BVS63RCV0jtEIhZvBs8CveOIu6VuKK9o2TAh3XcBh3v5xy3HUTRQo9Yqul0UVghtWK9o8iIVbFivSPLiL62zin0utSKFLpkYHQcBwViljEbHwr0jiKDOlTLw4WbD9v+ykkGrSWWBxH+SyNCE5rQhCY0oQlN6LcGHRGn5EV+faXShCY0oQlNaEITmtCEJjShCU1oQhOa0IQmNKEJTWhCE/o/hubJGkITmtCEJjShCU1oQhOa0IR2sd91+GoEUPAUnwAAAABJRU5ErkJggg==";
export const HILLS_ASSET = "asset-hills";

const t = (text: string, ...marks: Array<string | Json>): Node => ({ type: "text", text, ...(marks.length ? { marks: marks.map((mark) => (typeof mark === "string" ? { type: mark } : mark)) } : {}) });
const p = (...content: Array<Node | string>): Node => ({ type: "paragraph", content: content.map((part) => (typeof part === "string" ? t(part) : part)) });
const h = (level: number, text: string): Node => ({ type: "heading", attrs: { level }, content: [t(text)] });
const item = (...content: Node[]): Node => ({ type: "listItem", content });
const cell = (type: string, text: string, attrs: Json = {}): Node => ({ type, attrs: { colspan: 1, rowspan: 1, ...attrs }, content: [p(text)] });
const embed = (embedId: string): Node => ({ type: "spectraReference", attrs: { embedId, mode: "expanded" } });
const link = (href: string) => ({ type: "link", attrs: { href } });
const maths = (latex: string): Node => ({ type: "inlineEquation", attrs: { latex } });
const picture = (attrs: Json = {}): Node => ({ type: "image", attrs: { assetId: HILLS_ASSET, src: `/api/spectra/assets/content?assetId=${HILLS_ASSET}`, alt: "A house below two hills", ...attrs } });

export const VISUAL_HTML = `<div style="padding:16px;font:14px system-ui"><b>Reaction rate</b><svg viewBox="0 0 300 120" width="100%"><path d="M10 110 C 80 100 120 20 290 12" fill="none" stroke="#2b6cb0" stroke-width="3"/><text x="180" y="60" font-size="13">levels off</text></svg><canvas id="c" width="300" height="60"></canvas><script>const c=document.getElementById("c").getContext("2d");for(let i=0;i<10;i++){c.fillStyle="hsl("+i*30+" 60% 50%)";c.fillRect(i*30,60-i*6,24,i*6)}</script></div>`;

const FILLER = "Each trial was run three times at a constant temperature, and the mean was taken before the graph was drawn. The mass was read from the same balance, and the uncertainty is that of its last digit. ";

export const documentWork: Node = {
  type: "doc",
  content: [
    h(1, "How surface area changes the rate"),
    { attrs: { blockId: "block-intro" }, ...p("The question is ", t("how fast", "bold"), " calcium carbonate reacts with ", t("hydrochloric acid", "italic"), " when the chips are ", t("smaller", "underline"), ", where ", maths("r = \\frac{\\Delta V}{\\Delta t}"), " is the rate", { type: "footnote", attrs: { text: "Measured as the volume of gas in one second." } }, ". See ", t("the method", link("https://example.org/method")), " and ", t("a broken address", link("http://exa mple:99999/%%")), ".") },
    { type: "equation", attrs: { latex: "\\mathrm{CaCO_3 + 2HCl \\rightarrow CaCl_2 + H_2O + CO_2}", display: "block" } },
    h(2, "Results"),
    {
      type: "table", content: [
        { type: "tableRow", content: [cell("tableHeader", "Size"), cell("tableHeader", "Rate (cm³/s)", { colspan: 2 })] },
        { type: "tableRow", content: [cell("tableCell", "Large"), cell("tableCell", "0.42"), cell("tableCell", "±0.02")] },
        { type: "tableRow", content: [cell("tableCell", "Small"), cell("tableCell", "1.31"), cell("tableCell", "±0.05")] },
      ],
    },
    { type: "bulletList", content: [item(p("Small chips"), { type: "orderedList", content: [item(p("first run")), item(p("second run"))] }), item(p("Large chips"))] },
    { type: "taskList", content: [{ type: "taskItem", attrs: { checked: true }, content: [p("Weigh the chips")] }, { type: "taskItem", attrs: { checked: false }, content: [p("Repeat at 40 °C")] }] },
    { type: "callout", attrs: { type: "tip" }, content: [p("Keep the acid in excess."), { type: "bulletList", content: [item(p("same volume")), item(p("same concentration"))] }, embed("embed-cards")] },
    { type: "blockquote", content: [p("A rate is a slope."), embed("embed-graph")] },
    { type: "codeBlock", attrs: { language: "python" }, content: [t("rate = volume / time\nprint(f\"{rate:.2f} cm³/s\")")] },
    picture({ width: 320 }),
    { type: "chart", attrs: { data: { type: "column", title: "Mean rate", xTitle: "Size", yTitle: "cm³/s", categories: ["Large", "Medium", "Small"], series: [{ name: "Rate", values: [0.42, 0.8, 1.31] }] } } },
    h(2, "Everything else"),
    embed("embed-range"),
    embed("embed-slides"),
    embed("embed-board"),
    embed("embed-quiz"),
    embed("embed-code"),
    embed("embed-page"),
    { type: "visual", attrs: { title: "Rate over time", html: VISUAL_HTML } },
    embed("embed-gone"),
    { type: "pageBreak" },
    h(2, "Discussion"),
    ...Array.from({ length: 9 }, () => p(FILLER + FILLER)),
    p("The end", { type: "endnote", attrs: { text: "Kept for the appendix." } }, "."),
  ],
};

const box = (id: string, type: string, x: number, y: number, width: number, height: number, content: unknown, rest: Json = {}) => ({ id, type, x, y, width, height, rotation: 0, content, ...rest });
const words = (fontSize: number, rest: Json = {}) => ({ style: { fontSize, fontWeight: 430, color: "#000000", align: "left", ...rest } });

export const deckWork = {
  slides: [
    { id: "s1", title: "Rates of reaction", layoutId: "statement", speakerNotes: "Say what a rate is first.", objects: [box("a", "text", 90, 180, 820, 110, { text: "Rates of reaction" }, words(60, { fontWeight: 700 })), box("b", "text", 90, 310, 820, 60, { text: "Chemistry HL" }, words(26))] },
    { id: "s2", title: "Data", layoutId: "two-column", background: "#f4f7fb", objects: [
      box("a", "text", 60, 40, 880, 70, { text: "Smaller chips react faster" }, words(38, { fontWeight: 700 })),
      box("b", "table", 60, 140, 420, 180, { rows: [["Size", "Rate"], ["Large", "0.42"], ["Small", "1.31"]] }),
      box("c", "chart", 520, 130, 420, 300, { chartType: "column", title: "Mean rate", categories: ["Large", "Medium", "Small"], series: [{ name: "20 °C", categories: [], values: [0.42, 0.8, 1.31] }, { name: "40 °C", categories: [], values: [0.9, 1.6, 2.4] }], showLegend: true }),
      box("d", "text", 60, 350, 420, 150, { text: "Small\nLarge", paragraphs: [{ bullet: "bullet", runs: [{ text: "More " }, { text: "surface", bold: true }] }, { bullet: "bullet", runs: [{ text: "r = \\frac{V}{t}", math: true }] }] }, words(24)),
    ] },
    { id: "s3", title: "Pictures", objects: [
      box("a", "image", 60, 80, 400, 245, { assetId: HILLS_ASSET, name: "hills.png" }, { altText: "A house below two hills" }),
      box("b", "shape", 520, 90, 200, 120, { shape: "rounded-rectangle", text: "A shape" }, { rotation: 8, style: { fill: "#dbeafe", stroke: "#2563eb", radius: 12, fontSize: 20, color: "#000000" } }),
      box("c", "embed", 520, 250, 420, 250, { embedId: "embed-graph" }),
      box("d", "embed", 60, 350, 400, 170, {}, { sourceBinding: { artifactId: "work-cards", kind: "artifact" } }),
    ] },
  ],
  theme: { name: "Plain", tokens: {} },
  settings: { aspectRatio: "16:9", showSlideNumbers: true },
};

export const sheetWork = {
  workbook: { calculationMode: "automatic", locale: "en-GB" },
  activeSheetId: "results",
  sheets: [
    {
      id: "results", name: "Results", tables: [], frozenRows: 1, mergedRanges: ["A7:B7"], columnWidths: { "0": 150 },
      cells: {
        A1: { value: "Size", format: { bold: true, fillColor: "#dbeafe" } }, B1: { value: "Run 1", format: { bold: true, fillColor: "#dbeafe" } }, C1: { value: "Run 2", format: { bold: true, fillColor: "#dbeafe" } }, D1: { value: "Mean", format: { bold: true, fillColor: "#dbeafe" } },
        A2: { value: "Large" }, B2: { value: 0.41 }, C2: { value: 0.43 }, D2: { formula: "=AVERAGE(B2:C2)", format: { numberFormat: "number", decimals: 2 } },
        A3: { value: "Medium" }, B3: { value: 0.78 }, C3: { value: 0.82 }, D3: { formula: "=AVERAGE(B3:C3)", format: { numberFormat: "number", decimals: 2 } },
        A4: { value: "Small" }, B4: { value: 1.29 }, C4: { value: 1.33 }, D4: { formula: "=AVERAGE(B4:C4)", format: { numberFormat: "number", decimals: 2 }, note: "Checked twice" },
        A7: { value: "Mean of all, in both columns", format: { italic: true } }, C7: { formula: "=SUM(D2:D4)/3" },
      },
      charts: [{ id: "graph", type: "column", sourceRange: "A1:C4", title: "Rate by size", yTitle: "cm³/s", position: { x: 20, y: 290, width: 460, height: 260 } }],
    },
    { id: "raw", name: "Raw", tables: [], charts: [], cells: Object.fromEntries(Array.from({ length: 90 }, (_, row) => [[`A${row + 1}`, { value: row ? row : "Time (s)" }], [`B${row + 1}`, { value: row ? Math.round(60 * (1 - Math.exp(-row / 25)) * 10) / 10 : "Volume" }]]).flat()) },
  ],
};

const wave = (x: number, y: number, width: number, height: number): InkPoints => {
  const steps = 60;
  return { x: Float64Array.from({ length: steps }, (_, at) => x + (width * at) / steps), y: Float64Array.from({ length: steps }, (_, at) => y + height / 2 + Math.sin(at / 5) * (height / 2)) };
};
const strokes = [
  { id: "k1", tool: "pen" as const, color: "#1d4ed8", width: 3, points: wave(60, 420, 380, 60) },
  { id: "k2", tool: "highlighter" as const, color: "#fde047", width: 18, points: wave(70, 505, 260, 4) },
];
const frame = inkNodeFrame(strokes);
const node = (id: string, type: string, x: number, y: number, width: number, height: number, content: unknown, style: Json = {}, pageId = "page-1") => ({ id, type, pageId, layerId: `layer-${pageId}`, x, y, width, height, rotation: 0, zIndex: Number(id.slice(1)), content, style });

export const boardWork = {
  viewport: { x: 0, y: 0, zoom: 1, pageId: "page-1" },
  pages: [{ id: "page-1", name: "Collision theory" }, { id: "page-2", name: "Second page" }],
  layers: [{ id: "layer-page-1", pageId: "page-1", name: "Layer", visible: true, locked: false }, { id: "layer-page-2", pageId: "page-2", name: "Layer", visible: true, locked: false }],
  nodes: [
    node("n1", "text", 60, 40, 420, 56, { text: "Collision theory" }, { fontSize: 32, color: "var(--text-primary)" }),
    node("n2", "note", 60, 130, 220, 140, { text: "Faster when particles meet more often" }, { fill: "color-mix(in oklab, var(--accent-gold) 28%, var(--card-paper))", stroke: "transparent", color: "var(--text-primary)" }),
    node("n3", "shape", 380, 140, 200, 120, { text: "More surface", shape: "rounded" }, { fill: "#dbeafe", stroke: "#2563eb", color: "#000000" }),
    node("n4", "image", 660, 60, 360, 220, { assetId: HILLS_ASSET, name: "hills.png" }),
    { ...node("n5", "drawing", 0, 0, 0, 0, packInto(frame, strokes)), ...frame },
    node("n6", "embed", 660, 330, 420, 260, { embedId: "embed-graph" }),
    node("n7", "table", 60, 560, 320, 110, { rows: [["Topic", "Detail"], ["Rate", "Slope"]] }, { fill: "var(--card-paper)", stroke: "var(--card-border)" }),
    node("n8", "text", 60, 60, 420, 56, { text: "Page two" }, { fontSize: 28, color: "var(--text-primary)" }, "page-2"),
  ],
  edges: [{ id: "e1", pageId: "page-1", layerId: "layer-page-1", from: "n2", to: "n3", label: "so" }],
  zOrder: ["n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8"],
};

const media = { assetId: HILLS_ASSET, name: "hills.png", mediaType: "image/png", altText: "A house below two hills" };
export const cardsWork = {
  cards: [
    { id: "c1", variant: "basic", front: "What is a **rate**?", back: "The slope, $r = \\frac{\\Delta V}{\\Delta t}$", hint: "Think of a graph", explanation: "It falls as the acid is used up.", section: "Basics", tags: ["rates"] },
    { id: "c2", variant: "cloze", front: "Smaller chips have {{c1::more surface::how much?}} for their mass.", back: "", section: "Basics" },
    { id: "c3", variant: "basic", front: "Name what you see", back: "Hills", media: { ...media, placement: "front" }, section: "Pictures", bidirectional: true },
    { id: "c4", variant: "image_occlusion", front: "Label the picture", back: "", media, occlusions: [{ id: "o1", x: 0.1, y: 0.2, width: 0.3, height: 0.4, label: "Left hill" }, { id: "o2", x: 0.74, y: 0.06, width: 0.16, height: 0.28, label: "Sun" }], section: "Pictures" },
  ],
};

export const quizWork = {
  settings: { instructions: "Use a calculator where you need one." },
  questions: [
    { id: "q1", type: "multiple_choice", prompt: "Which reacts fastest, given $r \\propto A$?", options: ["Large chips", "Powder", "A single block"], optionIds: ["a", "b", "c"], correctAnswer: "Powder", explanation: "It has the most surface.", points: 1 },
    { id: "q2", type: "select_all", prompt: "Which raise the rate?", options: ["Heat", "More surface", "A lower concentration"], optionIds: ["a", "b", "c"], correctAnswers: ["Heat", "More surface"], points: 2 },
    { id: "q3", type: "true_false", prompt: "A catalyst is used up.", options: ["True", "False"], optionIds: ["a", "b"], correctAnswer: "False", media },
    { id: "q4", type: "numeric", prompt: "60 cm³ in 40 s. What is the rate in cm³/s?", options: [], correctAnswer: "1.5", numericTolerance: 0.05 },
    { id: "q5", type: "matching", prompt: "Match each quantity to its unit.", options: [], matchingPairs: [{ id: "m1", left: "Volume", right: "cm³" }, { id: "m2", left: "Time", right: "s" }, { id: "m3", left: "Rate", right: "cm³/s" }] },
    { id: "q6", type: "ordering", prompt: "Put the steps in order.", options: ["Weigh", "Add acid", "Time the gas"], optionIds: ["a", "b", "c"], correctAnswers: ["Weigh", "Add acid", "Time the gas"] },
    { id: "q7", type: "fill_blank", prompt: "The rate is the ____ of the graph.", options: [], correctAnswers: ["slope", "gradient"] },
    { id: "q8", type: "long_response", prompt: "Explain why the rate falls.", options: [], rubric: "Names the falling concentration and links it to collisions.", points: 4 },
  ],
};

export const codeWork = { runtime: "python", entryFileId: "main", files: [{ id: "main", path: "main.py", language: "python", source: "def rate(volume, time):\n    \"\"\"Mean rate in cm³/s.\"\"\"\n    return volume / time\n\nprint(rate(60, 40))" }, { id: "notes", path: "notes.md", language: "markdown", source: "# Notes\n\nVolumes in cm³." }], visualisation: { enabled: false } };
export const pageWork = { runtime: "browser", entryFileId: "index", files: [{ id: "index", path: "index.html", language: "html", source: `<!doctype html><title>Rates</title><body style="margin:0;font:16px system-ui"><main style="padding:24px"><h1>Rates</h1>${VISUAL_HTML}</main></body>` }], visualisation: { enabled: true, openMode: "preview" } };

const WORKS: Record<string, { kind: string; title: string; content: unknown }> = {
  "work-document": { kind: "document", title: "Rate of reaction", content: { tiptap: documentWork, pageSetup: { size: "a4", margins: "normal", header: "Chemistry IA", footer: "Page {PAGE} of {NUMPAGES}" } } },
  "work-letter": { kind: "document", title: "On its own paper", content: { tiptap: { type: "doc", content: [h(1, "Wide paper"), ...Array.from({ length: 12 }, () => p(FILLER + FILLER + FILLER))] }, pageSetup: { size: "letter", orientation: "landscape", margins: "wide" } } },
  "work-deck": { kind: "presentation", title: "Rates in slides", content: deckWork },
  "work-sheet": { kind: "sheets", title: "Rate results", content: sheetWork },
  "work-board": { kind: "whiteboard", title: "Collisions", content: boardWork },
  "work-cards": { kind: "flashcard_deck", title: "Rate cards", content: cardsWork },
  "work-quiz": { kind: "quiz", title: "Rate quiz", content: quizWork },
  "work-code": { kind: "code", title: "Rate script", content: codeWork },
  "work-page": { kind: "code", title: "Rates page", content: pageWork },
};
export const EXPORT_SET = Object.entries(WORKS).map(([artifactId, { kind, title }]) => ({ artifactId, kind, title }));

const EMBEDS: Record<string, { of: string; shows?: Json; state?: string }> = {
  "embed-cards": { of: "work-cards", shows: { show: "section", sections: ["c1", "c2"] } },
  "embed-graph": { of: "work-sheet", shows: { chart: "graph" } },
  "embed-range": { of: "work-sheet", shows: { range: "Results!A1:D4" } },
  "embed-slides": { of: "work-deck", shows: { show: "section", sections: ["s2"] } },
  "embed-board": { of: "work-board" },
  "embed-quiz": { of: "work-quiz", shows: { show: "section", sections: ["q1"] } },
  "embed-code": { of: "work-code" },
  "embed-page": { of: "work-page" },
  "embed-gone": { of: "work-cards", state: "deleted" },
};

const artifact = (id: string) => {
  const { kind, title, content } = WORKS[id]!;
  return { _id: id, blueprintKey: kind, title, content, tags: [], status: "active", createdAt: 0, updatedAt: 0 };
};
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const bytes = () => Uint8Array.from(atob(HILLS), (letter) => letter.charCodeAt(0));

const comment = (id: string, body: string, name: string, regionId: string, parentCommentId?: string) => ({ _id: id, artifactId: "work-document", authorAccountId: name, author: { accountId: name, name }, body, anchor: { regionId }, mentionedAccountIds: [], mentions: [], status: "open", createdAt: 1_700_000_000_000, updatedAt: 0, ...(parentCommentId ? { parentCommentId } : {}) });
const COMMENTS = [comment("comment-1", "Say which acid concentration this was.", "Maya", "block-intro"), comment("comment-2", "1.0 mol/dm³, I'll add it.", "Theo", "block-intro", "comment-1")];

/** Answers the reads an export makes with this set, as the account would (data/practice.ts). */
export const exportSetAnswer: PracticeAnswer = (url) => {
  const asked = url.searchParams;
  if (url.pathname === "/api/spectra/assets/content") return new Response(bytes(), { headers: { "content-type": "image/png" } });
  if (url.pathname === "/api/spectra/assets") return json({ ok: true, assets: [{ assetId: HILLS_ASSET, name: "hills.png", mediaType: "image/png", status: "active", downloadUrl: `/api/spectra/assets/content?assetId=${HILLS_ASSET}` }] });
  if (asked.get("action") === "artifactEmbed") {
    const embedId = asked.get("embedId") ?? "", found = EMBEDS[embedId];
    if (!found) return json({ embed: null });
    const { _id, blueprintKey, title, content } = artifact(found.of);
    return json({ embed: { embedId, state: found.state ?? "ready", mode: "expanded", interaction: "read", versionPolicy: "live", displayPreferences: found.shows, source: { artifactId: _id, blueprintKey, title, snapshot: { content } } } });
  }
  if (asked.get("action") === "artifactComments") return json({ comments: asked.get("artifactId") === "work-document" ? COMMENTS : [] });
  const id = asked.get("artifactId") ?? asked.get("id");
  if (id && WORKS[id]) return json({ artifact: artifact(id) });
  return null;
};
