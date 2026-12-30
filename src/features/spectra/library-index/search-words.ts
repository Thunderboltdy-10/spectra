import { NATIVE_FORMATS } from "../../../../shared/native-formats";

/*
 * The words a search is understood by (understand.ts), in every language
 * Spectra checks writing in: what kinds of things are called, how days are
 * named, and the small words that only join them. Written without accents, the
 * way what is typed is compared.
 */

const office = (key: keyof typeof NATIVE_FORMATS, older: string) => [...NATIVE_FORMATS[key].extensions, ...older.split(" ").filter(Boolean)];

const WORD_FILES = office("docx", "doc odt rtf pages");
const SHEET_FILES = office("xlsx", "xls xlsb ods csv numbers");
const SLIDE_FILES = office("pptx", "ppt pps odp key");

export type SearchType = {
  id: string;
  /** What its label in the box says. */
  label: string;
  /** Library types (`typeKey`) that are one. */
  typeKeys?: readonly string[];
  /** A file, or an artifact that came from one, of these extensions. */
  files?: readonly string[];
  /** Things in the tree that aren't artifacts. */
  kinds?: readonly ("folder" | "workspace" | "thread")[];
  words: string;
};

/** Longer names win over shorter ones, so "tableau blanc" is never read as a word and a colour. */
export const SEARCH_TYPES: readonly SearchType[] = [
  {
    id: "slides",
    label: "Slides",
    typeKeys: ["presentation"],
    files: SLIDE_FILES,
    words: "slide, slides, slideshow, slideshows, slide deck, slide decks, presentation, presentations, presentacion, presentaciones, diapositiva, diapositivas, diapositive, diapositives, diapos, diaporama, diaporamas, prasentation, prasentationen, folien, presentazione, presentazioni, apresentacao, apresentacoes, presentatie, presentaties, dia's, presentacio, presentacions",
  },
  { id: "powerpoint", label: "PowerPoint", files: SLIDE_FILES, words: "powerpoint, powerpoints, pptx, ppt" },
  {
    id: "document",
    label: "Documents",
    typeKeys: ["document"],
    files: WORD_FILES,
    words: "document, documents, doc, docs, documento, documentos, dokument, dokumente, documenti, documenten",
  },
  {
    id: "word",
    label: "Word",
    files: WORD_FILES,
    words: "docx, word doc, word docs, word document, word documents, word file, word files, documento word, documentos word, documento de word, documentos de word, document word, documents word, word-dokument, word-dokumente, word dokument, word dokumente, documenti word, documentos do word, word-document, word-documenten, documents de word",
  },
  {
    id: "sheets",
    label: "Spreadsheets",
    typeKeys: ["sheets"],
    files: SHEET_FILES,
    words: "spreadsheet, spreadsheets, sheets, hoja de calculo, hojas de calculo, tableur, tableurs, feuille de calcul, feuilles de calcul, tabelle, tabellen, foglio di calcolo, fogli di calcolo, planilha, planilhas, folha de calculo, folhas de calculo, rekenblad, rekenbladen, full de calcul, fulls de calcul",
  },
  { id: "excel", label: "Excel", files: SHEET_FILES, words: "excel, excels, xlsx, xls" },
  {
    id: "quiz",
    label: "Quizzes",
    typeKeys: ["quiz"],
    words: "quiz, quizzes, quizes, quizs, cuestionario, cuestionarios, questionnaire, questionnaires, questionario, questionari, questionarios, quizzen, questionaris, questionari",
  },
  {
    id: "flashcards",
    label: "Flashcards",
    typeKeys: ["flashcard_deck"],
    words: "flashcard, flashcards, flash card, flash cards, study deck, study decks, tarjetas, tarjetas de estudio, tarjetas de memoria, cartes memoire, carte memoire, karteikarten, lernkarten, schede di studio, cartoes de memoria, cartoes de estudo, leerkaarten, targetes",
  },
  {
    id: "whiteboard",
    label: "Whiteboards",
    typeKeys: ["whiteboard"],
    words: "whiteboard, whiteboards, pizarra, pizarras, tableau blanc, tableaux blancs, lavagna, lavagne, quadro branco, quadros brancos, pissarra, pissarres",
  },
  { id: "onenote", label: "OneNote", files: ["one", "onepage", "onenote", "onetoc2"], words: "onenote" },
  { id: "code", label: "Code projects", typeKeys: ["code"], words: "code, code project, code projects, codigo, codice, codi" },
  { id: "visual", label: "Visuals", typeKeys: ["visual"], words: "visual, visuals, visualisation, visualisations, visualization, visualizations, visuales, visuel, visuels, visuali, visuais" },
  {
    id: "task",
    label: "Tasks",
    typeKeys: ["planner_task"],
    words: "task, tasks, to-do, to-dos, tarea, tareas, tache, taches, aufgabe, aufgaben, compito, compiti, tarefa, tarefas, taak, taken, tasca, tasques",
  },
  {
    id: "timetable",
    label: "Timetables",
    typeKeys: ["timetable"],
    words: "timetable, timetables, horario, horarios, emploi du temps, stundenplan, stundenplane, orario, orari, rooster, roosters, lesrooster, horari, horaris",
  },
  { id: "agent", label: "Agents", typeKeys: ["agent"], words: "agent, agents, agente, agentes, agenten, agenti" },
  { id: "pdf", label: "PDFs", files: ["pdf"], words: "pdf, pdfs, pdf's" },
  {
    id: "image",
    label: "Images",
    files: ["png", "jpg", "jpeg", "gif", "webp", "heic", "svg"],
    words: "image, images, picture, pictures, photo, photos, png, jpg, jpeg, imagen, imagenes, foto, fotos, foto's, bild, bilder, immagine, immagini, imagem, imagens, afbeelding, afbeeldingen, imatge, imatges",
  },
  {
    id: "file",
    label: "Files",
    typeKeys: ["resource"],
    words: "file, files, archivo, archivos, fichero, ficheros, fichier, fichiers, datei, dateien, arquivo, arquivos, ficheiro, ficheiros, bestand, bestanden, fitxer, fitxers",
  },
  { id: "folder", label: "Folders", kinds: ["folder"], words: "folder, folders, carpeta, carpetas, dossier, dossiers, ordner, cartella, cartelle, pasta, pastas, mappen, carpetes" },
  // "space" alone is as often a subject as a kind of place.
  { id: "space", label: "Spaces", kinds: ["workspace"], words: "spaces, espacios, espaces, spazi, espacos, espais, ruimtes" },
  {
    id: "thread",
    label: "Conversations",
    kinds: ["thread"],
    words: "chats, conversation, conversations, conversacion, conversaciones, unterhaltung, unterhaltungen, conversazione, conversazioni, conversa, conversas, gesprek, gesprekken, converses",
  },
];

/** A stretch of days counted back from today: the day, week, month or year it names. */
export type DaySpan = { unit: "day" | "week" | "month" | "year"; back: number; label: string };

const DAY_WORDS: ReadonlyArray<readonly [DaySpan, string]> = [
  [{ unit: "day", back: 0, label: "Today" }, "today, hoy, aujourd'hui, heute, oggi, hoje, vandaag, avui"],
  [{ unit: "day", back: 1, label: "Yesterday" }, "yesterday, ayer, hier, gestern, ieri, ontem, gisteren, ahir"],
  [{ unit: "week", back: 0, label: "This week" }, "this week, esta semana, cette semaine, diese woche, dieser woche, questa settimana, deze week, aquesta setmana"],
  [
    { unit: "week", back: 1, label: "Last week" },
    "last week, semana pasada, semaine derniere, semaine passee, letzte woche, letzter woche, vorige woche, settimana scorsa, scorsa settimana, semana passada, vorige week, afgelopen week, setmana passada",
  ],
  [{ unit: "month", back: 0, label: "This month" }, "this month, este mes, ce mois, ce mois-ci, diesen monat, diesem monat, questo mese, deze maand, aquest mes"],
  [
    { unit: "month", back: 1, label: "Last month" },
    "last month, mes pasado, mois dernier, mois passe, letzten monat, letztem monat, letzter monat, mese scorso, scorso mese, mes passado, vorige maand, afgelopen maand, mes passat",
  ],
  [{ unit: "year", back: 0, label: "This year" }, "this year, este ano, cette annee, dieses jahr, diesem jahr, quest'anno, dit jaar, aquest any"],
  [
    { unit: "year", back: 1, label: "Last year" },
    "last year, ano pasado, annee derniere, l'an dernier, an dernier, letztes jahr, letztem jahr, anno scorso, l'anno scorso, scorso anno, ano passado, vorig jaar, afgelopen jaar, any passat, l'any passat",
  ],
];

/** Words that say the one before this one: "last monday", "lundi dernier". */
export const LAST_WORDS = new Set(
  "last, past, previous, pasado, pasada, dernier, derniere, passe, letzten, letzter, letztem, letztes, vorigen, scorso, scorsa, passado, passada, vorige, afgelopen, passat".split(", "),
);

const UNIT_WORDS: ReadonlyArray<readonly [DaySpan["unit"], string]> = [
  ["day", "day, days, dia, dias, jour, jours, tag, tage, tagen, giorno, giorni, dag, dagen, dies"],
  ["week", "week, weeks, semana, semanas, semaine, semaines, woche, wochen, settimana, settimane, weken, setmana, setmanes"],
  ["month", "month, months, mes, meses, mois, monat, monate, monaten, mese, mesi, maand, maanden, mesos"],
  ["year", "year, years, ano, anos, an, ans, annee, annees, jahr, jahre, jahren, anno, anni, jaar, jaren, any, anys"],
];

/** "3 days ago", around the number and its unit: what stands before, and after. */
export const AGO: ReadonlyArray<readonly [before: string, after: string]> = [
  ["", "ago"],
  ["hace", ""],
  ["il y a", ""],
  ["vor", ""],
  ["", "fa"],
  ["fa", ""],
  ["ha", ""],
  ["", "geleden"],
];

/** "the last 7 days", in front of the number or behind it. */
export const LATEST: ReadonlyArray<readonly [before: string, after: string]> = [
  ["last", ""],
  ["past", ""],
  ["ultimos", ""],
  ["ultimas", ""],
  ["", "derniers"],
  ["les", "derniers jours"],
  ["letzten", ""],
  ["ultimi", ""],
  ["ultime", ""],
  ["laatste", ""],
  ["afgelopen", ""],
  ["darrers", ""],
  ["darreres", ""],
];

/** Small words that only lead up to what was understood ("slides from last week") and are left out with it. */
export const JOINING = new Set(
  "a, about, at, by, for, from, i, in, inside, made, my, of, on, the, to, with, al, de, del, desde, el, en, la, las, lo, los, mi, mis, au, aux, d, dans, depuis, des, du, le, les, mes, sur, am, aus, das, dem, den, der, die, im, meine, mit, seit, vom, von, zu, da, dal, dalla, dei, della, di, il, miei, nel, nella, sul, ao, da, das, do, dos, em, meus, minhas, na, nas, no, nos, o, os, een, het, mijn, op, sinds, uit, van, amb, dels, els, les, pel".split(", "),
);

/** Short month names, English only: in other languages they are ordinary words ("set", "out", "mar"). */
export const SHORT_MONTHS: Readonly<Record<string, number>> = { jan: 0, feb: 1, apr: 3, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

/** The languages whose own names for months and weekdays are read (`Intl` has the names). */
export const DATE_LANGUAGES = ["en", "es", "fr", "de", "it", "pt", "nl", "ca"] as const;

const spread = <T>(list: ReadonlyArray<readonly [T, string]>) => new Map(list.flatMap(([value, words]) => words.split(", ").map((word) => [word, value] as const)));

export const DAY_SPANS: ReadonlyMap<string, DaySpan> = spread(DAY_WORDS);
export const UNITS: ReadonlyMap<string, DaySpan["unit"]> = spread(UNIT_WORDS);
export const TYPE_WORDS: ReadonlyMap<string, SearchType> = new Map(SEARCH_TYPES.flatMap((type) => type.words.split(", ").map((word) => [word, type] as const)));
export const typeById = (id: string) => SEARCH_TYPES.find((type) => type.id === id);
