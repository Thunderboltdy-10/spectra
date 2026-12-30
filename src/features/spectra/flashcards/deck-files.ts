import { deckCards } from "../components/artifact-studio";
import { clozePrompt, type DeckCard } from "../components/artifact-content-model";
import { assetReader, pictureExtension } from "../files/asset-files";
import { embedHtml, embedPictures, onlyWords } from "../files/embed-pictures";
import type { LoadedWork } from "../files/paper-load";
import { plainWords } from "../files/equation-text";
import { plainHtml, type HtmlWriter } from "../files/plain-html";
import { plainTextFromStored } from "../rich-content/adapters";
import { delimitedValue } from "../sheets/model";

/*
 * Flashcards for other programs: a real Anki deck, Quizlet's import text and
 * plain rows.
 */

/** Anki sets equations with MathJax between these. */
const ANKI: HtmlWriter = { math: (latex, block) => {
  // Two braces together would end a gap.
  const safe = latex.replace(/\}(?=\})/g, "} ").replace(/\{(?=\{)/g, "{ ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return block ? `\\[${safe}\\]` : `\\(${safe}\\)`;
} };
const CLOZE = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/gi;

const CSS = ".card{font-family:Georgia,serif;font-size:21px;line-height:1.45;text-align:center;color:black;background-color:white}.hint,.more{font-size:16px;color:#666;margin-top:14px}img{max-width:100%;height:auto}.cloze{font-weight:bold;color:#1f7a4d}table{margin:0 auto;border-collapse:collapse}td,th{padding:4px 8px}pre{text-align:left}";
const field = (name: string, ord: number) => ({ name, ord, sticky: false, rtl: false, font: "Arial", size: 20, media: [] });
const side = (name: string, ord: number, qfmt: string, afmt: string) => ({ name, ord, qfmt, afmt, did: null, bqfmt: "", bafmt: "" });
const EXTRA = '{{#Hint}}<div class="hint">{{hint:Hint}}</div>{{/Hint}}';
const MORE = '{{#More}}<div class="more">{{More}}</div>{{/More}}';

/** Always the same, so every deck from Spectra shares its three note types in Anki. */
const TYPE_ID = 1_735_400_000_000;

/** The note types a deck uses: one side, both ways round, and gaps. */
function noteTypes(seconds: number) {
  const type = (id: number, name: string, kind: 0 | 1, flds: string[], tmpls: ReturnType<typeof side>[], req: unknown[]) => ({
    id, name, type: kind, mod: seconds, usn: -1, sortf: 0, did: 1, tmpls, flds: flds.map(field), css: CSS, tags: [], vers: [], req,
    latexPre: "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n", latexPost: "\\end{document}",
  });
  const front = `{{Front}}${EXTRA}`, back = `{{FrontSide}}<hr id=answer>{{Back}}${MORE}`;
  const flds = ["Front", "Back", "Hint", "More"];
  return {
    basic: type(TYPE_ID, "Spectra card", 0, flds, [side("Card 1", 0, front, back)], [[0, "any", [0]]]),
    both: type(TYPE_ID + 1, "Spectra card (both ways)", 0, flds, [side("Card 1", 0, front, back), side("Card 2", 1, "{{Back}}", `{{FrontSide}}<hr id=answer>{{Front}}${MORE}`)], [[0, "any", [0]], [1, "any", [1]]]),
    cloze: type(TYPE_ID + 2, "Spectra gaps", 1, ["Text", "Back", "Hint", "More"], [side("Gaps", 0, `{{cloze:Text}}${EXTRA}`, `{{cloze:Text}}<div class="more">{{Back}}</div>${MORE}`)], [[0, "any", [0]]]),
  };
}

/** What Anki finds doubles by: the first eight digits of the first field's SHA-1. */
async function checksum(text: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text.replace(/<[^>]*>/g, ""))));
  return parseInt([...digest.slice(0, 4)].map((byte) => byte.toString(16).padStart(2, "0")).join(""), 16);
}

/** The same card keeps the same identity, so a deck imported again is brought up to date instead of doubled. */
async function identity(text: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...digest.slice(0, 10)].map((byte) => byte.toString(36).padStart(2, "0")).join("").slice(0, 18);
}

/** A picture with its covered parts: closed with their numbers in front, open with their names behind. */
async function maskedPicture(bytes: Uint8Array, mediaType: string, card: DeckCard, open: boolean): Promise<Uint8Array> {
  const image = await createImageBitmap(new Blob([bytes as BlobPart], { type: mediaType }));
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0);
  const size = Math.max(12, Math.round(image.width / 32));
  (card.occlusions ?? []).forEach((mask, index) => {
    const x = mask.x * image.width, y = mask.y * image.height, width = mask.width * image.width, height = mask.height * image.height;
    context.fillStyle = open ? "rgba(255,255,255,0.8)" : "rgb(29,27,34)";
    context.fillRect(x, y, width, height);
    context.lineWidth = Math.max(1, size / 12);
    context.strokeStyle = "rgb(24,155,106)";
    if (open) context.strokeRect(x, y, width, height);
    context.fillStyle = open ? "rgb(20,20,20)" : "rgb(255,255,255)";
    context.font = `600 ${size}px sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(open ? mask.label || String(index + 1) : String(index + 1), x + width / 2, y + height / 2, Math.max(width, size * 6));
  });
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("A picture couldn't be drawn.");
  return new Uint8Array(await blob.arrayBuffer());
}

export async function ankiFile(decks: readonly LoadedWork[], name: string): Promise<Uint8Array> {
  const [{ default: initSqlJs }, { zipSync, strToU8 }] = await Promise.all([import("sql.js"), import("fflate")]);
  const SQL = await initSqlJs({ locateFile: () => "/vendor/sql-wasm.wasm" });
  const database = new SQL.Database();
  const files: Record<string, Uint8Array> = {}, names: Record<string, string> = {};
  const base = Date.now(), seconds = Math.floor(base / 1000);
  const types = noteTypes(seconds);
  const deckRow = (id: number, title: string) => ({ id, name: title, mod: seconds, usn: -1, desc: "", dyn: 0, conf: 1, collapsed: false, browserCollapsed: false, extendNew: 0, extendRev: 0, newToday: [0, 0], revToday: [0, 0], lrnToday: [0, 0], timeToday: [0, 0] });
  const decksById: Record<string, ReturnType<typeof deckRow>> = { 1: deckRow(1, "Default") };
  const keep = (bytes: Uint8Array, extension: string) => {
    const at = String(Object.keys(names).length), own = `spectra-${base.toString(36)}-${at}.${extension}`;
    files[at] = bytes;
    names[at] = own;
    return own;
  };
  try {
    database.run(`CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null);
CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_notes_usn on notes (usn); CREATE INDEX ix_cards_usn on cards (usn); CREATE INDEX ix_revlog_usn on revlog (usn); CREATE INDEX ix_cards_nid on cards (nid); CREATE INDEX ix_cards_sched on cards (did, queue, due); CREATE INDEX ix_revlog_cid on revlog (cid); CREATE INDEX ix_notes_csum on notes (csum);`);
    let id = base, due = 0;
    for (const [at, deck] of decks.entries()) {
      const asset = assetReader(deck.notes);
      const did = base + 10 + at;
      // Anki nests decks with "::"; a name holding one stays one deck.
      const own = deck.title.replaceAll("::", ": ");
      decksById[did] = deckRow(did, decks.length > 1 ? `${name.replaceAll("::", ": ")}::${own}` : own);
      // One picture, however many cards show it.
      const embeds = new Map([...(await embedPictures(deck))].map(([embedId, pictures]) => [embedId, embedHtml(pictures, (picture) => keep(picture.bytes, "png"))]));
      const writer: HtmlWriter = { ...ANKI, embed: (embedId) => embeds.get(embedId) ?? "" };
      for (const card of deckCards(deck.content)) {
        const html = (value: string | undefined) => (value?.trim() ? plainHtml(value, writer) : "");
        const cloze = card.variant === "cloze" && /\{\{c\d+::/i.test(card.front + card.back);
        let front = html(card.front), back = html(card.back);
        let type = card.bidirectional ? types.both : types.basic;
        if (cloze) {
          type = types.cloze;
          if (!/\{\{c\d+::/i.test(card.front)) [front, back] = [back, front];
        }
        if (card.media?.mediaType.startsWith("image/")) {
          const picture = await asset(card.media.assetId);
          const shown = (file: string) => `<div><img src="${file}" alt=""></div>`;
          if (picture && card.variant === "image_occlusion") {
            front += shown(keep(await maskedPicture(picture.bytes, picture.mediaType, card, false), "png"));
            back += shown(keep(await maskedPicture(picture.bytes, picture.mediaType, card, true), "png"));
          } else if (picture) {
            const file = shown(keep(picture.bytes, pictureExtension(picture.mediaType)));
            if (card.media.placement === "back") back += file;
            else front += file;
          }
        } else if (card.media) deck.notes.add("a sound or film", "sounds and films", "left out, as only pictures go along", card.media.assetId);
        const accepted = card.acceptedAlternatives?.length ? `Also right: ${card.acceptedAlternatives.map((word) => plainTextFromStored(word)).join(", ")}` : "";
        const fields = [front || " ", back, html(card.hint), [html(card.explanation), accepted].filter(Boolean).join("<br>")];
        const tags = [...(card.tags ?? []), card.section ?? ""].map((tag) => tag.trim().replace(/\s+/g, "-")).filter(Boolean);
        const nid = id++;
        database.run("INSERT INTO notes VALUES (?,?,?,?,-1,?,?,?,?,0,'')", [nid, await identity(`${deck.artifactId}:${card.id}`), type.id, seconds, tags.length ? ` ${tags.join(" ")} ` : "", fields.join("\u001f"), plainTextFromStored(card.front), await checksum(fields[0]!)]);
        const orders = cloze ? [...new Set([...fields[0]!.matchAll(CLOZE)].map((gap) => Math.max(0, Number(gap[1]) - 1)))] : type.tmpls.map((_, order) => order);
        for (const order of orders) database.run("INSERT INTO cards VALUES (?,?,?,?,?,-1,0,0,?,0,0,0,0,0,0,0,0,'')", [id++, nid, did, order, seconds, ++due]);
      }
    }
    if (!due) throw new Error("There are no cards in this deck yet.");
    const conf = { nextPos: due + 1, estTimes: true, activeDecks: [1], sortType: "noteFld", timeLim: 0, sortBackwards: false, addToCur: true, curDeck: 1, newBury: true, newSpread: 0, dueCounts: true, curModel: String(TYPE_ID), collapseTime: 1200 };
    const dconf = { 1: { id: 1, name: "Default", mod: 0, usn: 0, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false, new: { bury: true, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 7], order: 1, perDay: 20, separate: true }, rev: { bury: true, ease4: 1.3, fuzz: 0.05, ivlFct: 1, maxIvl: 36500, minSpace: 1, perDay: 200 }, lapse: { delays: [10], leechAction: 0, leechFails: 8, minInt: 1, mult: 0 } } };
    database.run("INSERT INTO col VALUES (1,?,?,?,11,0,0,0,?,?,?,?,'{}')", [seconds, base, base, JSON.stringify(conf), JSON.stringify(Object.fromEntries(Object.values(types).map((type) => [type.id, type]))), JSON.stringify(decksById), JSON.stringify(dconf)]);
    return zipSync({ "collection.anki2": database.export(), media: strToU8(JSON.stringify(names)), ...files }, { level: 6 });
  } finally {
    database.close();
  }
}

/** Quizlet reads a term, a tab and its meaning on each line, and only words. */
export function quizletText(decks: readonly LoadedWork[]): string {
  const lines = decks.map((deck) => onlyWords(deck, "Quizlet's import takes only words")).flatMap((deck) => deckCards(deck.content).flatMap((card) => {
    const words = (value: string) => plainWords(value).replace(/\s*\n+\s*/g, " / ").replace(/\t/g, " ").trim();
    if (card.media) deck.notes.add("a picture", "pictures", "left out, as Quizlet's import takes only words", card.id);
    if (/\$|data-(?:inline-)?equation/.test(card.front + card.back)) deck.notes.add("an equation", "equations", "written in plain letters, as Quizlet's import takes only words", card.id);
    const cloze = card.variant === "cloze";
    const front = words(cloze ? clozePrompt(card.front) : card.front);
    const back = [cloze ? [...card.front.matchAll(CLOZE)].map((gap) => words(gap[2]!)).join(", ") : words(card.back), card.variant === "image_occlusion" ? (card.occlusions ?? []).map((mask) => mask.label).filter(Boolean).join(", ") : ""].filter(Boolean).join(" / ");
    return front || back ? [`${front}\t${back}`] : [];
  }));
  if (!lines.length) throw new Error("There are no cards in this deck yet.");
  return lines.join("\n");
}

const COLUMNS: ReadonlyArray<[string, (card: DeckCard) => string]> = [
  ["Type", (card) => card.variant ?? "basic"],
  ["Front", (card) => card.front],
  ["Back", (card) => card.back],
  ["Hint", (card) => card.hint ?? ""],
  ["Explanation", (card) => card.explanation ?? ""],
  ["Accepted alternatives", (card) => (card.acceptedAlternatives ?? []).join(";")],
  ["Section", (card) => card.section ?? ""],
  ["Tags", (card) => (card.tags ?? []).join(";")],
  ["Difficulty", (card) => card.difficulty ?? "medium"],
  ["Learning objective", (card) => card.learningObjective ?? ""],
  ["Language", (card) => card.language ?? ""],
  ["Sources", (card) => (card.sourceRefs ?? []).join(";")],
  ["Bidirectional", (card) => String(card.bidirectional === true)],
  ["Media name", (card) => card.media?.name ?? ""],
  ["Hidden regions", (card) => String(card.occlusions?.length ?? 0)],
];

/** Cards as rows, in the columns Spectra's own import reads back. */
export function cardRows(loaded: LoadedWork): string {
  const deck = onlyWords(loaded, "rows hold only words");
  const cards = deckCards(deck.content);
  for (const card of cards) if (card.media) deck.notes.add("a picture", "pictures", "named, not included, as rows hold only words", card.id);
  return [COLUMNS.map(([name]) => name), ...cards.map((card) => COLUMNS.map(([, value]) => value(card).replaceAll("\0", "")))].map((row) => row.map(delimitedValue).join(",")).join("\r\n");
}

