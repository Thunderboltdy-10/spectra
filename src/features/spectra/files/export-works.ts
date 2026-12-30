"use client";

import { requestSpectra } from "../data/request";
import { exportNotes, type ExportNotes } from "./export-notes";
import { EXPORT_FORMATS, exportFileNames, exportPlan, formatFor, skippedWords, zipNames, type ExportFormat, type ExportPacking, type ExportWork } from "./export-plan";
import type { PaperPage } from "./paper-cut";
import type { LoadedWork } from "./paper-load";

/*
 * Every way a work leaves Spectra. Each is read whole once (paper-load.ts),
 * then drawn as its own pages (paper.tsx) for a PDF, the printer and pictures,
 * or written as the file another program opens. All of it on the person's own
 * device. What a format can't hold is said once, after.
 */

export type MadeFile = { name: string; mediaType: string; bytes: Uint8Array };
export type ExportResult = {
  /** The file, or none when it was printed or put into another service. */
  name: string;
  blob: Blob | null;
  count: number;
  /** What the file leaves out or shows another way, in plain sentences. */
  notes: string[];
  printed?: true;
  /** Where it opens in the service it was sent to. */
  opened?: Array<{ title: string; url: string }>;
};
export type ExportOptions = { format: ExportFormat; packing: ExportPacking; name: string; /** Which Google or Microsoft account it goes to; the first that takes files otherwise. */ connectionId?: string; /** Takes the print window to open it later, instead of now. */ holdPrint?: (open: () => Promise<void>) => void; onProgress?: (done: number, total: number) => void; signal?: AbortSignal };

export const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const encoded = (text: string) => new TextEncoder().encode(text);
const stop = (signal?: AbortSignal) => { if (signal?.aborted) throw new DOMException("The export was stopped.", "AbortError"); };

const read = async (work: ExportWork, notes: ExportNotes) => (await import("./paper-load")).loadPaperWork(work, notes);

async function drawn(loaded: LoadedWork, take: (page: PaperPage) => Promise<void> | void, signal?: AbortSignal) {
  const { withPaper } = await import("./paper");
  await withPaper(loaded, async (pages) => {
    for (const page of pages) {
      stop(signal);
      await take(page);
    }
  });
}

/** The file a work was added as, or has been kept as since, byte for byte. */
export async function keptFile(artifactId: string): Promise<MadeFile | null> {
  const response = await requestSpectra(`/api/spectra/native?artifactId=${encodeURIComponent(artifactId)}`, { cache: "no-store" });
  if (!response.ok) return null;
  const named = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get("content-disposition") ?? "")?.[1];
  return { name: named ? decodeURIComponent(named) : "", mediaType: response.headers.get("content-type") ?? "application/octet-stream", bytes: new Uint8Array(await response.arrayBuffer()) };
}

type Maker = (loaded: LoadedWork, signal?: AbortSignal) => Promise<MadeFile[]>;

const text = (format: ExportFormat, name: string, words: string): MadeFile => ({ name: exportFileNames([name], EXPORT_FORMATS[format].extension)[0]!, mediaType: EXPORT_FORMATS[format].mediaType, bytes: encoded(words) });
const file = (format: ExportFormat, name: string, bytes: Uint8Array): MadeFile => ({ name: exportFileNames([name], EXPORT_FORMATS[format].extension)[0]!, mediaType: EXPORT_FORMATS[format].mediaType, bytes });

/** One work as the file or files of one format. A PDF, the printer and the services are handled below. */
const MAKERS: Partial<Record<ExportFormat, Maker>> = {
  word: async (loaded) => [file("word", loaded.title, await (await import("./office-files")).wordFile([loaded]))],
  powerpoint: async (loaded) => [file("powerpoint", loaded.title, await (await import("./office-files")).powerpointFile(loaded))],
  excel: async (loaded) => [file("excel", loaded.title, await (await import("./office-files")).excelFile(loaded))],
  markdown: async (loaded) => (await import("./markdown-file")).markdownFiles(loaded),
  png: async (loaded, signal) => {
    const { pagePng } = await import("./paper-out");
    const pages: Uint8Array[] = [];
    await drawn(loaded, async (page) => { pages.push(await pagePng(page)); }, signal);
    return pages.map((bytes, index) => file("png", pages.length > 1 ? `${loaded.title} ${String(index + 1).padStart(String(pages.length).length, "0")}` : loaded.title, bytes));
  },
  svg: async (loaded) => (await import("./board-svg")).boardSvgFiles(loaded),
  csv: async (loaded) => {
    if (loaded.kind === "sheets") {
      const { sheetCsv } = await import("../sheets/csv");
      const first = sheetCsv(loaded.content);
      if (!first) throw new Error("There is nothing in this sheet yet.");
      const sheets = [first, ...first.others.flatMap((name) => sheetCsv(loaded.content, name) ?? [])];
      return sheets.map((sheet) => text("csv", sheets.length > 1 ? `${loaded.title} - ${sheet.name}` : loaded.title, `\uFEFF${sheet.csv}`));
    }
    if (loaded.kind === "quiz") return [text("csv", loaded.title, `\uFEFF${(await import("../quiz/quiz-files")).quizRows(loaded)}`)];
    return [text("csv", loaded.title, `\uFEFF${(await import("../flashcards/deck-files")).cardRows(loaded)}`)];
  },
  anki: async (loaded) => [file("anki", loaded.title, await (await import("../flashcards/deck-files")).ankiFile([loaded], loaded.title))],
  quizlet: async (loaded) => [text("quizlet", loaded.title, (await import("../flashcards/deck-files")).quizletText([loaded]))],
  moodle: async (loaded) => [text("moodle", loaded.title, await (await import("../quiz/quiz-files")).moodleXml(loaded))],
  qti: async (loaded) => [file("qti", `${loaded.title} QTI`, await (await import("../quiz/quiz-files")).qtiFile(loaded))],
  kahoot: async (loaded) => [file("kahoot", `${loaded.title} Kahoot`, await (await import("../quiz/quiz-files")).kahootFile(loaded))],
  json: async (loaded) => [text("json", loaded.title, (await import("../quiz/quiz-files")).quizData(loaded))],
  files: async (loaded) => (await import("./code-files")).codeFiles(loaded),
  original: async (loaded) => {
    const kept = await keptFile(loaded.artifactId);
    if (!kept) throw new Error("The file couldn't be read. Check your connection, then try again.");
    const own = /\.[a-z0-9]{1,8}$/i.exec(kept.name)?.[0] ?? (loaded.artifact.nativeFormat ? `.${loaded.artifact.nativeFormat}` : "");
    return [{ ...kept, name: exportFileNames([loaded.title.replace(new RegExp(`${own.replace(".", "\\.")}$`, "i"), "")], own.slice(1) || "bin")[0]! }];
  },
};

async function pdfFile(loaded: readonly LoadedWork[], title: string, signal?: AbortSignal, each?: () => void) {
  const { PaperPdf } = await import("./paper-out");
  const pdf = new PaperPdf(title);
  for (const work of loaded) {
    let first = loaded.length > 1;
    await drawn(work, async (page) => {
      await pdf.page(page);
      if (first) pdf.mark(work.title);
      first = false;
    }, signal);
    each?.();
  }
  return file("pdf", title, await bytesOf(pdf.blob()));
}

const reason = (error: unknown) => (error instanceof Error && error.message ? error.message : "It couldn't be read.");
const zipped = async (files: readonly MadeFile[]) => {
  const { zipSync } = await import("fflate");
  const names = zipNames(files);
  // Office files, PDFs and pictures are compressed already; the zip only holds them.
  return new Blob([zipSync(Object.fromEntries(files.map(({ bytes }, index) => [names[index]!, bytes])), { level: 1 }) as BlobPart], { type: "application/zip" });
};

export async function exportWorks(works: readonly ExportWork[], options: ExportOptions): Promise<ExportResult> {
  const { format, name, signal } = options;
  const plan = exportPlan(works, format);
  const total = plan.ready.length;
  if (!total) throw new Error(works.length === 1 ? `“${works[0]!.title || "Untitled"}” has nothing to export yet.` : "None of these has anything to export yet.");
  const notes = exportNotes();
  const one = total === 1 || (plan.canBeOne && options.packing === "one") || format === "print";
  let done = 0;
  options.onProgress?.(0, total);
  const step = () => options.onProgress?.(++done, total);

  // One that fails is named and the rest go on; when none is left, its reason is the answer.
  let failed: unknown;
  const loaded: LoadedWork[] = [];
  const attempt = async <T,>(work: ExportWork, make: () => Promise<T>): Promise<T | null> => {
    try {
      return await make();
    } catch (error) {
      if (signal?.aborted || total === 1) throw error;
      failed ??= error;
      notes.say(`“${work.title || "Untitled"}” was left out. ${reason(error)}`);
      return null;
    }
  };
  const said = () => {
    const skipped = skippedWords(plan.skipped);
    if (skipped) notes.say(skipped);
    return notes.list();
  };
  const title = total === 1 ? plan.ready[0]!.title || "Untitled" : name;

  if (format === "google" || format === "onedrive") {
    const { sendFile } = await import("./send-file");
    const opened: Array<{ title: string; url: string }> = [];
    for (const work of plan.ready) {
      stop(signal);
      await attempt(work, async () => {
        const own = await read(work, notes);
        for (const made of await filesOf(own, formatForService(work.kind), signal)) opened.push({ title: own.title, url: await sendFile(format, made, { connectionId: options.connectionId, signal }) });
      });
      step();
    }
    if (!opened.length) throw failed;
    return { name: title, blob: null, count: opened.length, notes: said(), opened };
  }

  if (one && (total > 1 || format === "pdf" || format === "print")) {
    for (const work of plan.ready) {
      stop(signal);
      const own = await attempt(work, () => read(work, notes));
      if (own) loaded.push(own);
    }
    if (!loaded.length) throw failed;
    const whole = loaded.length === 1 && total === 1 ? loaded[0]!.title : title;
    if (format === "print") {
      const { PaperPrint } = await import("./paper-print");
      const print = new PaperPrint();
      for (const work of loaded) {
        await drawn(work, (page) => print.page(page), signal);
        step();
      }
      if (options.holdPrint) options.holdPrint(() => print.print(whole));
      else await print.print(whole);
      return { name: whole, blob: null, count: loaded.length, notes: said(), printed: true };
    }
    if (total > 1 || format === "pdf") {
      const made =
        format === "pdf" ? await pdfFile(loaded, whole, signal, step)
        : format === "word" ? file("word", whole, await (await import("./office-files")).wordFile(loaded))
        : format === "anki" ? file("anki", whole, await (await import("../flashcards/deck-files")).ankiFile(loaded, whole))
        : text("quizlet", whole, (await import("../flashcards/deck-files")).quizletText(loaded));
      return { name: made.name, blob: new Blob([made.bytes as BlobPart], { type: made.mediaType }), count: loaded.length, notes: said() };
    }
  }

  const files: MadeFile[] = [];
  let count = 0;
  for (const work of plan.ready) {
    stop(signal);
    await attempt(work, async () => {
      files.push(...(await filesOf(await read(work, notes), formatFor(work.kind, format)!, signal)));
      count += 1;
    });
    step();
  }
  if (!files.length) throw failed ?? new Error("There was nothing to export.");
  if (files.length === 1) return { name: files[0]!.name, blob: new Blob([files[0]!.bytes as BlobPart], { type: files[0]!.mediaType }), count, notes: said() };
  return { name: exportFileNames([total === 1 ? title : name], "zip")[0]!, blob: await zipped(files), count, notes: said() };
}

/** What a service is sent: the Office file a type becomes, its pages otherwise, a file as it is. */
const formatForService = (kind: string): ExportFormat => formatFor(kind, "office") ?? "pdf";

async function filesOf(loaded: LoadedWork, format: ExportFormat, signal?: AbortSignal): Promise<MadeFile[]> {
  if (format === "pdf") return [await pdfFile([loaded], loaded.title, signal)];
  const make = MAKERS[format];
  if (!make) throw new Error(`This can't be exported as ${EXPORT_FORMATS[format].label}.`);
  return make(loaded, signal);
}
